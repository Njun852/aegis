import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import book from "@/components/book/book.module.css";
import styles from "./privacy.module.css";

export const metadata: Metadata = {
  title: "Privacy Policy · AEGIS",
  description: "What information AEGIS keeps, why, who it is shared with, and how to have it removed.",
};

/**
 * The public privacy policy. Customers who book online, chat through Facebook
 * Messenger or get a text from the shop can read it without an account, and
 * Meta asks for its address when a Page is connected. It names only what AEGIS
 * actually stores; when a feature changes what is kept, change this page too.
 */
const UPDATED = "December 9, 2026";

const SECTIONS: { title: string; body: ReactNode }[] = [
  {
    title: "Who we are",
    body: (
      <p>
        AEGIS is the system an auto service shop uses to run its bookings, customer
        messages, quotations, job orders and books. This page explains what information
        AEGIS keeps about you, why, and what you can ask us to do with it. The shop you
        deal with is responsible for your information in AEGIS.
      </p>
    ),
  },
  {
    title: "What we collect",
    body: (
      <>
        <p>We only keep what you give us, or what we need to serve you:</p>
        <ul>
          <li>
            <strong>When you book online:</strong> your name, mobile number, how you heard about
            us, your vehicle&apos;s make, model, plate number and year, the service you want,
            your preferred date and time, and any notes you add.
          </li>
          <li>
            <strong>When you message our Facebook Page:</strong> the name Facebook shares with us,
            an ID that only identifies you to our Page, the messages you send (we keep the most
            recent 40 per conversation), and, if you started the chat from one of our ads, which
            ad it was.
          </li>
          <li>
            <strong>When you email us:</strong> your email address, your messages and their
            attachments.
          </li>
          <li>
            <strong>When we do business with you:</strong> quotations, job orders, invoices,
            payments and receipts, with the name, contact details and vehicle details they carry.
          </li>
          <li>
            <strong>Shop staff who sign in:</strong> name, email address, role, and a record of
            changes they make in AEGIS.
          </li>
        </ul>
      </>
    ),
  },
  {
    title: "How we use it",
    body: (
      <ul>
        <li>To confirm, schedule and carry out your service.</li>
        <li>To reply to your messages and emails, and send you quotations and invoices.</li>
        <li>To send you text messages about your booking or the shop, which you can ask us to stop.</li>
        <li>To keep accurate business and tax records.</li>
        <li>To see which of our ads bring in customers, counted in totals rather than by person.</li>
      </ul>
    ),
  },
  {
    title: "Who we share it with",
    body: (
      <>
        <p>
          We do not sell your information. We share it only with the services AEGIS needs to
          work, and only as much as each one needs:
        </p>
        <ul>
          <li>
            <strong>Meta (Facebook):</strong> to receive and answer Messenger chats and to read
            our ad results.
          </li>
          <li>
            <strong>OpenAI:</strong> some features send the text or images involved to OpenAI to
            help staff draft email replies, read uploaded receipts and bills, read photos for a
            quotation, or answer questions about the shop&apos;s own records. Messenger chats are
            not sent.
          </li>
          <li>
            <strong>Our text message provider:</strong> your mobile number and the message, to
            deliver it.
          </li>
          <li>
            <strong>Our email provider and our hosting provider:</strong> to send and receive
            email and to store AEGIS&apos;s data.
          </li>
        </ul>
        <p>We may also disclose information when the law requires it.</p>
      </>
    ),
  },
  {
    title: "Cookies",
    body: (
      <p>
        AEGIS uses one cookie, and only for shop staff, to keep them signed in. There are no
        advertising or tracking cookies. When you book online, your network address is used to
        stop repeated submissions and is not kept with your booking.
      </p>
    ),
  },
  {
    title: "How long we keep it",
    body: (
      <p>
        We keep booking, customer and message records while they are useful for serving you.
        Invoices, payments and other business records are kept as long as tax and accounting
        rules require. Email attachments opened in AEGIS are held for 30 days. Information we
        no longer need is deleted.
      </p>
    ),
  },
  {
    title: "Keeping it safe",
    body: (
      <p>
        AEGIS is served over an encrypted connection. Only shop staff with an account can see
        your information, and each one sees only what their role needs. Staff passwords are stored
        only as a one-way hash, and the keys AEGIS uses to reach other services are stored
        encrypted.
      </p>
    ),
  },
  {
    title: "Your rights",
    body: (
      <p>
        Under the Philippine Data Privacy Act of 2012, you can ask what information we hold about
        you, ask us to correct it, ask us to delete it, or object to how we use it. You can also
        complain to the National Privacy Commission.
      </p>
    ),
  },
  {
    title: "Deleting your information",
    body: (
      <>
        <p>
          To have your information deleted, including your Messenger conversation, send a message
          to our Facebook Page saying you want your data deleted. Tell us the name and mobile
          number you used so we can find your records.
        </p>
        <p>
          We will delete what we hold about you and reply to confirm. Invoices and payment records
          the law requires us to keep are kept for that period only, and then deleted.
        </p>
      </>
    ),
  },
  {
    title: "Contact us",
    body: (
      <p>
        For any question about this policy or your information, send a message to our Facebook
        Page. If we change this policy, we will update this page and the date below.
      </p>
    ),
  },
];

export default function PrivacyPage() {
  return (
    <div className={book.page}>
      <header className={book.header}>
        <div className={book.headerInner}>
          <Link href="/privacy" className={book.brand}>
            <span className={book.brandMark} aria-hidden>
              A
            </span>
            <span style={{ minWidth: 0 }}>
              <span className={book.brandName}>AEGIS</span>
              <span className={book.brandSub}>Privacy policy</span>
            </span>
          </Link>
        </div>
      </header>
      <main className={book.main}>
        <p className={book.eyebrow}>Privacy</p>
        <h1 className={book.title}>Privacy Policy</h1>
        <p className={book.lead}>
          How AEGIS handles the information you share when you book a service, message us or do
          business with us.
        </p>
        <p className={styles.updated}>Last updated {UPDATED}</p>

        <div className={`${book.card} ${styles.body}`}>
          {SECTIONS.map((section) => (
            <section key={section.title} className={book.section}>
              <h2>{section.title}</h2>
              {section.body}
            </section>
          ))}
        </div>
      </main>
    </div>
  );
}
