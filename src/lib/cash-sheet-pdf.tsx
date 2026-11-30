import "server-only";

import { Document, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { sheetDay, type CashSheet } from "@/lib/account-periods";
import { formatAmount, formatQuoteDay } from "@/lib/quotations";

/**
 * An account's money in and out as the shop's petty cash sheet, for printing
 * or filing: the balance going in ("BALANCE MONEY"), then each day in red with
 * its vouchers (PCV No., particulars, amount), a ruled day total and the
 * balance after the day. Money that came in, such as a petty cash
 * replenishment, has its own Received column so the balance still adds up,
 * and beside its particulars how it was paid ("GCASH", "QR / CASH"), as on
 * the daily sales sheet.
 *
 * Built-in fonts, which have no peso sign, so amounts print as plain numbers
 * as on the sheet.
 */

const RED = "#C00000";
const GRID = "#C9CED6";

const styles = StyleSheet.create({
  page: { paddingVertical: 32, paddingHorizontal: 30, fontFamily: "Helvetica", fontSize: 9, color: "#111" },
  title: { fontFamily: "Helvetica-Bold", fontSize: 14, letterSpacing: 0.4 },
  sub: { fontSize: 9, color: "#444", marginTop: 2 },
  row: { flexDirection: "row", borderBottomWidth: 0.5, borderColor: GRID, minHeight: 16, alignItems: "center" },
  head: { flexDirection: "row", borderTopWidth: 1, borderBottomWidth: 1, borderColor: "#111", paddingVertical: 4, marginTop: 14 },
  headText: { fontFamily: "Helvetica-Bold", fontSize: 8, letterSpacing: 0.3 },
  date: { width: 48, paddingHorizontal: 3 },
  voucher: { width: 78, paddingHorizontal: 3 },
  particulars: { flex: 1, paddingHorizontal: 3 },
  payType: { width: 78, paddingHorizontal: 3, textAlign: "center" },
  amount: { width: 64, paddingHorizontal: 3, textAlign: "right" },
  received: { width: 64, paddingHorizontal: 3, textAlign: "right" },
  balance: { width: 68, paddingHorizontal: 3, textAlign: "right" },
  bold: { fontFamily: "Helvetica-Bold" },
  red: { color: RED, fontFamily: "Helvetica-Bold" },
  ruled: { borderTopWidth: 0.9, borderColor: "#111", paddingTop: 1 },
  muted: { color: "#666" },
  totals: { marginTop: 14, alignSelf: "flex-end", width: 250, borderTopWidth: 1, borderColor: "#111", paddingTop: 4 },
  totalRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 2 },
  signatures: { flexDirection: "row", gap: 24, marginTop: 40 },
  signature: { flex: 1, borderTopWidth: 0.8, borderColor: "#111", paddingTop: 3, fontSize: 8, color: "#444", textAlign: "center" },
  footer: { position: "absolute", bottom: 16, left: 30, right: 30, flexDirection: "row", justifyContent: "space-between", fontSize: 7, color: "#888" },
});

/** A payment type wraps between words; only one too long for its column is broken. */
const wholeWord = (word: string) => (word.length > 14 ? (word.match(/.{1,10}/g) ?? [word]) : [word]);

export interface CashSheetPdfProps {
  sheet: CashSheet;
  businessName: string;
  accountName: string;
  /** Who exported it, printed on the "Prepared by" line. */
  preparedBy: string;
  /** "Nov 28, 2026 · 14:05" */
  printedAt: string;
}

function CashSheetDocument({ sheet, businessName, accountName, preparedBy, printedAt }: CashSheetPdfProps) {
  const anyIn = sheet.inCents > 0;
  const range = sheet.from === sheet.to ? formatQuoteDay(sheet.from) : `${formatQuoteDay(sheet.from)} to ${formatQuoteDay(sheet.to)}`;
  return (
    <Document title={`${accountName} · ${range}`} author={businessName}>
      <Page size="A4" style={styles.page}>
        <Text style={styles.title}>{businessName.toUpperCase()}</Text>
        <Text style={styles.sub}>
          {accountName} · daily expenses · {range}
        </Text>

        <View style={styles.head} fixed>
          <Text style={[styles.date, styles.headText]}>DATE</Text>
          <Text style={[styles.voucher, styles.headText]}>PCV NO.</Text>
          <Text style={[styles.particulars, styles.headText]}>PARTICULARS</Text>
          {anyIn && <Text style={[styles.payType, styles.headText]}>PAYMENT TYPE</Text>}
          <Text style={[styles.amount, styles.headText]}>AMOUNT</Text>
          <Text style={[styles.received, styles.headText]}>{anyIn ? "RECEIVED" : ""}</Text>
          <Text style={[styles.balance, styles.headText]}>BALANCE</Text>
        </View>

        {/* The balance going in, as the sheet's BALANCE MONEY line. */}
        <View style={[styles.row, { minHeight: 22 }]}>
          <Text style={styles.date} />
          <Text style={styles.voucher} />
          <Text style={[styles.particulars, styles.bold, { textAlign: "right" }]}>BALANCE MONEY</Text>
          {anyIn && <Text style={styles.payType} />}
          <Text style={[styles.amount, styles.bold]}>{formatAmount(sheet.startCents)}</Text>
          <Text style={styles.received} />
          <Text style={styles.balance} />
        </View>

        {sheet.days.map((day) => (
          <View key={day.dateKey} wrap={false}>
            {day.rows.map((row, index) => (
              <View key={`${day.dateKey}-${index}`} style={styles.row}>
                <Text style={[styles.date, styles.red]}>{index === 0 ? sheetDay(day.dateKey) : ""}</Text>
                <Text style={[styles.voucher, styles.bold, { fontSize: 8 }]}>{row.voucher}</Text>
                <Text style={styles.particulars}>{row.particulars.toUpperCase()}</Text>
                {anyIn && (
                  <Text style={styles.payType} hyphenationCallback={wholeWord}>
                    {row.paymentType.toUpperCase()}
                  </Text>
                )}
                <Text style={styles.amount}>{row.outCents ? formatAmount(row.outCents) : ""}</Text>
                <Text style={styles.received}>{row.inCents ? formatAmount(row.inCents) : ""}</Text>
                <Text style={styles.balance} />
              </View>
            ))}
            {/* The day's total under a rule, and what is left after it. */}
            <View style={[styles.row, { minHeight: 18 }]}>
              <Text style={styles.date} />
              <Text style={styles.voucher} />
              <Text style={styles.particulars} />
              {anyIn && <Text style={styles.payType} />}
              <Text style={[styles.amount, styles.ruled]}>{formatAmount(day.outCents)}</Text>
              <Text style={[styles.received, day.inCents ? styles.ruled : {}]}>{day.inCents ? formatAmount(day.inCents) : ""}</Text>
              <Text style={[styles.balance, styles.ruled, styles.bold]}>{formatAmount(day.endCents)}</Text>
            </View>
          </View>
        ))}

        {sheet.days.length === 0 && (
          <View style={[styles.row, { minHeight: 24 }]}>
            <Text style={[styles.particulars, styles.muted]}>Nothing moved through {accountName} in this period.</Text>
          </View>
        )}

        <View style={styles.totals} wrap={false}>
          <View style={styles.totalRow}>
            <Text>Balance money</Text>
            <Text>{formatAmount(sheet.startCents)}</Text>
          </View>
          {anyIn && (
            <View style={styles.totalRow}>
              <Text>Add: received</Text>
              <Text>{formatAmount(sheet.inCents)}</Text>
            </View>
          )}
          <View style={styles.totalRow}>
            <Text>Less: total expenses</Text>
            <Text>{formatAmount(sheet.outCents)}</Text>
          </View>
          <View style={[styles.totalRow, { borderTopWidth: 0.8, borderColor: "#111", marginTop: 2, paddingTop: 3 }]}>
            <Text style={styles.bold}>Balance at end</Text>
            <Text style={styles.bold}>{formatAmount(sheet.endCents)}</Text>
          </View>
        </View>

        <View style={styles.signatures} wrap={false}>
          <Text style={styles.signature}>Prepared by{preparedBy ? `: ${preparedBy}` : ""}</Text>
          <Text style={styles.signature}>Checked by</Text>
          <Text style={styles.signature}>Approved by</Text>
        </View>

        <View style={styles.footer} fixed>
          <Text>
            {businessName} · {accountName} · printed {printedAt}
          </Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}

export async function renderCashSheetPdf(props: CashSheetPdfProps): Promise<Buffer> {
  return renderToBuffer(<CashSheetDocument {...props} />);
}

/** "AutoBlitz-Petty-cash-2026-11-01-to-2026-11-30.pdf" */
export function cashSheetFilename(businessName: string, accountName: string, from: string, to: string): string {
  const safe = (text: string) => text.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "Account";
  return `${safe(businessName)}-${safe(accountName)}-${from === to ? from : `${from}-to-${to}`}.pdf`;
}
