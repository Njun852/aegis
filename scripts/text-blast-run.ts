/**
 * One Text Blast pass, from the command line.
 *
 *   npm run sms:run
 *
 * Does what the in-server timers do: the reminder sweep for each business that
 * has it switched on, then any message whose chosen time has come. It is for
 * a host where the server does not stay running, so an external scheduler
 * (Windows Task Scheduler, cron) can call this instead. Run it every few
 * minutes there: a timed message goes out on the first run after its time.
 *
 * Safe to run alongside the timers, or twice: each text is claimed before it
 * is sent, and a car gets one text per due date.
 */
import { dispatchAllBusinesses, sweepAllBusinesses } from "@/lib/sms/timer";
import clientPromise from "@/lib/db/mongodb";

await sweepAllBusinesses();
await dispatchAllBusinesses();
console.log("✓ Text Blast sweep finished");
await (await clientPromise).close();
