"use client";

import dynamic from "next/dynamic";

/**
 * Finance's forms and drawers, each in its own bundle and loaded the first
 * time one is opened, so a tab carries only the code for what it shows.
 * Import these instead of the modules themselves.
 */

export const ExpenseModal = dynamic(() => import("./expense-modal").then((mod) => mod.ExpenseModal));
export const ExpenseDrawer = dynamic(() => import("./expense-drawer").then((mod) => mod.ExpenseDrawer));
export const ExpenseHistoryDrawer = dynamic(() => import("./expense-history").then((mod) => mod.ExpenseHistoryDrawer));
export const BillModal = dynamic(() => import("./bill-modal").then((mod) => mod.BillModal));
export const InvoiceModal = dynamic(() => import("./invoice-modal").then((mod) => mod.InvoiceModal));
export const PayBillModal = dynamic(() => import("./pay-bill-modal").then((mod) => mod.PayBillModal));
export const CollectModal = dynamic(() => import("./collect-modal").then((mod) => mod.CollectModal));
export const MoneyModal = dynamic(() => import("./money-modal").then((mod) => mod.MoneyModal));
export const TransferModal = dynamic(() => import("./transfer-modal").then((mod) => mod.TransferModal));
export const CountModal = dynamic(() => import("./count-modal").then((mod) => mod.CountModal));
export const AccountModal = dynamic(() => import("./account-modal").then((mod) => mod.AccountModal));
export const AccountDrawer = dynamic(() => import("./account-drawer").then((mod) => mod.AccountDrawer));
export const PaymentDrawer = dynamic(() => import("./payment-drawer").then((mod) => mod.PaymentDrawer));
export const IntakeDrawer = dynamic(() => import("./intake-drawer").then((mod) => mod.IntakeDrawer));
export const BillDrawer = dynamic(() => import("./bill-drawer").then((mod) => mod.BillDrawer));
export const InvoiceDrawer = dynamic(() => import("./invoice-drawer").then((mod) => mod.InvoiceDrawer));
