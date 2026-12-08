"use client";

import dynamic from "next/dynamic";

/**
 * The Finance tabs, each in its own bundle. The page is a Server Component,
 * and a Server Component's imports all ship together, so it renders these
 * instead: opening one tab loads only that tab's code.
 */

export const OverviewPanel = dynamic(() => import("./overview-panel").then((mod) => mod.OverviewPanel));
export const IncomePanel = dynamic(() => import("./income-panel").then((mod) => mod.IncomePanel));
export const StandingPanel = dynamic(() => import("./standing-panel").then((mod) => mod.StandingPanel));
export const ReportsPanel = dynamic(() => import("./reports-panel").then((mod) => mod.ReportsPanel));
export const DailySalesPanel = dynamic(() => import("./daily-sales-panel").then((mod) => mod.DailySalesPanel));
export const PettyCashPanel = dynamic(() => import("./petty-cash-panel").then((mod) => mod.PettyCashPanel));
export const AccountsPanel = dynamic(() => import("./accounts-panel").then((mod) => mod.AccountsPanel));
export const IntakePanel = dynamic(() => import("./intake-panel").then((mod) => mod.IntakePanel));
export const ReceivablesPanel = dynamic(() => import("./receivables-panel").then((mod) => mod.ReceivablesPanel));
export const PayablesPanel = dynamic(() => import("./payables-panel").then((mod) => mod.PayablesPanel));
