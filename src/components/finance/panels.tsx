"use client";

import dynamic from "next/dynamic";

/**
 * The Finance tabs, each in its own bundle. The page is a Server Component,
 * and a Server Component's imports all ship together, so it renders these
 * instead: opening one tab loads only that tab's code.
 */

export const OverviewPanel = dynamic(() => import("./overview-panel").then((mod) => mod.OverviewPanel));
export const StandingPanel = dynamic(() => import("./standing-panel").then((mod) => mod.StandingPanel));
export const SavedReports = dynamic(() => import("./saved-reports").then((mod) => mod.SavedReports));
export const DailySalesPanel = dynamic(() => import("./daily-sales-panel").then((mod) => mod.DailySalesPanel));
export const ExpensesPanel = dynamic(() => import("./expenses-panel").then((mod) => mod.ExpensesPanel));
export const PettyCashPanel = dynamic(() => import("./petty-cash-panel").then((mod) => mod.PettyCashPanel));
export const AccountsPanel = dynamic(() => import("./accounts-panel").then((mod) => mod.AccountsPanel));
export const IntakePanel = dynamic(() => import("./intake-panel").then((mod) => mod.IntakePanel));
export const ReceivablesPanel = dynamic(() => import("./receivables-panel").then((mod) => mod.ReceivablesPanel));
export const PayablesPanel = dynamic(() => import("./payables-panel").then((mod) => mod.PayablesPanel));
