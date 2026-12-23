"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useBusiness } from "@/components/business/business-provider";
import { Button } from "@/components/ui";

/** "Dec 23, 2026, 2:05 PM", the shop's time. */
function printStamp(): string {
  return new Date().toLocaleString("en-US", { timeZone: "Asia/Manila", month: "short", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/**
 * Prints one sheet by itself. The browser's print window opens on the sheet
 * under the business's name, what it is and when it was printed, with the rest
 * of the screen left out (the `.aegis-print-sheet` rules in globals.css). The
 * same window saves it as a PDF.
 */
export function PrintButton({
  title,
  period,
  landscape = false,
  disabled,
  children,
}: {
  title: string;
  /** The month or days it covers. */
  period: string;
  /** For the wide sheets. */
  landscape?: boolean;
  disabled?: boolean;
  /** The sheet as it is on screen. */
  children: ReactNode;
}) {
  const { activeBusiness } = useBusiness();
  // The sheet is on the page, for paper only, from the click until the print window closes.
  const [printing, setPrinting] = useState<{ stamp: string } | null>(null);

  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(null);
    window.addEventListener("afterprint", done);
    // The name offered when it is saved as a PDF.
    const pageTitle = document.title;
    document.title = `${activeBusiness.name} - ${title} - ${period}`;
    window.print();
    return () => {
      window.removeEventListener("afterprint", done);
      document.title = pageTitle;
    };
  }, [printing, activeBusiness.name, title, period]);

  return (
    <>
      <Button size="sm" variant="secondary" icon="printer" disabled={disabled} onClick={() => setPrinting({ stamp: printStamp() })}>
        Print
      </Button>
      {printing &&
        createPortal(
          <div className="aegis-print-sheet">
            {/* No page margin, so the browser has nowhere to print its address and date lines; the sheet pads itself. */}
            <style>{`@page { size: ${landscape ? "landscape" : "portrait"}; margin: 0; }`}</style>
            <div style={{ fontSize: "15px", lineHeight: "20px", fontWeight: 700 }}>{activeBusiness.name}</div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 16, marginBottom: 8, fontSize: "12px", lineHeight: "18px" }}>
              <span>
                <strong>{title}</strong> · {period}
              </span>
              <span>Printed {printing.stamp}</span>
            </div>
            {children}
          </div>,
          document.body,
        )}
    </>
  );
}
