/**
 * Semaphore adapter rehearsal.
 *
 *   npm run sms:provider-check
 *
 * Proves the adapter in src/lib/sms/provider.ts sends what Semaphore expects
 * and reads every kind of answer truthfully: accepted, refused, a bad key, the
 * rate limit, a network rejection, and a dropped connection.
 *
 * Nothing leaves this machine. `fetch` is replaced before the adapter is used,
 * and the API key is a fake set only inside this process, so no text is sent
 * and no credit is spent whatever is in .env.local.
 */
import assert from "node:assert/strict";

process.env.SEMAPHORE_API_KEY = "fake-key-for-rehearsal";
process.env.SEMAPHORE_SENDER_NAME = "AUTOBLITZ";

interface Call {
  url: string;
  form: URLSearchParams;
}
const calls: Call[] = [];
let answer: () => Response | Promise<Response> = () => new Response("[]");

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  calls.push({ url: String(input), form: new URLSearchParams(String(init?.body ?? "")) });
  return answer();
}) as typeof fetch;

const { getSmsProvider, smsProviderName, toSemaphoreNumber } = await import("@/lib/sms/provider");

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// ---- Switched on by the key alone ----------------------------------------------------

assert.equal(smsProviderName(), "semaphore");
const provider = getSmsProvider();
assert.ok(provider);
console.log("  ok    a key in the environment connects Semaphore");

// ---- Numbers ----------------------------------------------------------------------------

assert.equal(toSemaphoreNumber("+639171234567"), "09171234567");
assert.equal(toSemaphoreNumber("+14155550123"), null);
assert.equal(toSemaphoreNumber("+63212345678"), null, "a landline is not a mobile");
console.log("  ok    +639XXXXXXXXX becomes 09XXXXXXXXX; anything else is refused");

// ---- Accepted ---------------------------------------------------------------------------

answer = () => json([{ message_id: 12345, recipient: "639171234567", status: "Pending", network: "Globe" }]);
const accepted = await provider.send("+639171234567", "Hi Maria, your car is due for service. AUTOBLITZ");
assert.deepEqual(accepted, { ok: true, id: "12345" });
const sent = calls.at(-1)!;
assert.equal(sent.url, "https://api.semaphore.co/api/v4/messages");
assert.equal(sent.form.get("apikey"), "fake-key-for-rehearsal");
assert.equal(sent.form.get("number"), "09171234567");
assert.equal(sent.form.get("message"), "Hi Maria, your car is due for service. AUTOBLITZ");
assert.equal(sent.form.get("sendername"), "AUTOBLITZ");
console.log("  ok    accepted: sends key, number, message and sender name; keeps Semaphore's message id");

// ---- Refusals, each in words a person can act on ---------------------------------------

answer = () => json({ sendername: ["The senderame supplied is not valid."] });
let result = await provider.send("+639171234567", "Hello");
assert.equal(result.ok, false);
assert.match(!result.ok ? result.error : "", /senderame supplied is not valid/);

answer = () => json(["Your current balance of 0 credits is not sufficient."]);
result = await provider.send("+639171234567", "Hello");
assert.match(!result.ok ? result.error : "", /balance of 0 credits/);

answer = () => json({ message: "Unauthenticated." }, 401);
result = await provider.send("+639171234567", "Hello");
assert.match(!result.ok ? result.error : "", /SEMAPHORE_API_KEY/);

answer = () => json({ message: "Too Many Attempts." }, 429);
result = await provider.send("+639171234567", "Hello");
assert.match(!result.ok ? result.error : "", /limit/);

answer = () => json([{ message_id: 9, status: "Failed" }]);
result = await provider.send("+639171234567", "Hello");
assert.match(!result.ok ? result.error : "", /network rejected/);

answer = () => new Response("<html>Bad Gateway</html>", { status: 502 });
result = await provider.send("+639171234567", "Hello");
assert.equal(result.ok, false, "an HTML error page is never read as accepted");
console.log("  ok    refused, no credit, bad key, rate limit, network rejection and a bad gateway all read as failed, with the reason");

// ---- Never sent at all -------------------------------------------------------------------

const before = calls.length;
result = await provider.send("+14155550123", "Hello");
assert.match(!result.ok ? result.error : "", /Philippine mobile/);
result = await provider.send("+639171234567", "Test drive your new car");
assert.match(!result.ok ? result.error : "", /TEST/);
assert.equal(calls.length, before, "neither reached Semaphore");
console.log("  ok    a foreign number, or a text starting with \"TEST\" (which Semaphore silently drops), never reaches Semaphore");

// ---- A dropped connection throws, for the sweep to record ------------------------------

answer = () => {
  throw new TypeError("fetch failed");
};
await assert.rejects(provider.send("+639171234567", "Hello"), /fetch failed/);
console.log("  ok    a network fault throws, and the sweep marks that text failed");

// ---- Spacing between calls ----------------------------------------------------------------

answer = () => json([{ message_id: 1, status: "Pending" }]);
const started = Date.now();
await provider.send("+639171234567", "One");
await provider.send("+639171234567", "Two");
await provider.send("+639171234567", "Three");
assert.ok(Date.now() - started >= 950, "three calls take at least two gaps of half a second");
console.log("  ok    calls are spaced half a second apart, under Semaphore's 120 a minute");

// ---- A long message goes as several texts, none cut ----------------------------------------

const paragraph = (word: string) => `${word} ${"we thank you for your trust and support this year. ".repeat(6).trim()}`;
const letter = `A HEARTFELT THANK YOU ❤️\n\n${[1, 2, 3, 4].map((n) => paragraph(`Para${n}`)).join("\n\n")}\n\nMerry Christmas! 🎄`;
assert.ok(letter.length > 1024, "longer than Semaphore keeps");
let id = 100;
answer = () => json([{ message_id: id++, status: "Pending" }]);
const sentBefore = calls.length;
const long = await provider.send("+639171234567", letter);
const sentParts = calls.slice(sentBefore).map((call) => call.form.get("message")!);
assert.ok(long.ok, "a long message is accepted");
assert.equal(long.ok && long.id, "100,101", "each part's message id is kept");
assert.equal(sentParts.length, 2);
assert.ok(sentParts.every((part) => part.length <= 1000), "no part is long enough for Semaphore to cut");
assert.equal(sentParts.join("\n\n"), letter, "every word is sent, in order, split at a paragraph");
assert.ok(sentParts[1].endsWith("Merry Christmas! 🎄"), "the last line, tree and all, goes out");

let partCall = 0;
answer = () => (partCall++ === 0 ? json([{ message_id: 7, status: "Pending" }]) : json(["Your current balance of 0 credits is not sufficient."]));
const half = await provider.send("+639171234567", letter);
assert.match(!half.ok ? half.error : "", /Only 1 of 2 parts went out\. Part 2: .*balance of 0 credits/, "a half-sent message says so");

const beforeTest = calls.length;
const testPart = await provider.send("+639171234567", `${"Hello there. ".repeat(76).trim()}\n\nTest drive our new car!`);
assert.match(!testPart.ok ? testPart.error : "", /one part of this long message/);
assert.equal(calls.length, beforeTest, "a part starting with TEST is caught before anything is sent");
console.log("  ok    a message over 1,000 characters goes as several texts, split at a paragraph, none cut");

// ---- A business's own key, tested without sending ------------------------------------------

const { checkSemaphoreAccount, semaphoreProvider } = await import("@/lib/sms/provider");
answer = () => json({ account_id: 1, account_name: "Auto Blitz", status: "Active", credit_balance: "1250" });
let account = await checkSemaphoreAccount("business-key");
assert.equal(account.ok, true);
assert.equal(account.ok && account.creditBalance, 1250);
assert.equal(account.ok && account.accountName, "Auto Blitz");
assert.ok(calls.at(-1)!.url.includes("/account/sendernames?apikey=business-key"), "reads the approved sender names too");

let step = 0;
answer = () =>
  step++ === 0
    ? json({ account_id: 1, account_name: "Auto Blitz", credit_balance: 10 })
    : json([{ name: "AUTOBLITZ", status: "Active" }, { name: "OLDNAME", status: "Pending" }]);
account = await checkSemaphoreAccount("business-key");
assert.deepEqual(account.ok && account.senderNames, ["AUTOBLITZ"], "only approved names count");

answer = () => json({ apikey: ["The selected apikey is invalid."] }, 400);
account = await checkSemaphoreAccount("wrong");
assert.equal(account.ok, false);
assert.match(!account.ok ? account.error : "", /apikey is invalid/, "Semaphore's own words come back");
answer = () => new Response("", { status: 401 });
account = await checkSemaphoreAccount("wrong");
assert.match(!account.ok ? account.error : "", /refused the API key/);
answer = () => {
  throw new TypeError("fetch failed");
};
account = await checkSemaphoreAccount("business-key");
assert.match(!account.ok ? account.error : "", /Could not reach Semaphore/);
console.log("  ok    a business's key is checked against its account, with credit and sender names, without sending");

answer = () => json([{ message_id: 7, status: "Pending" }]);
const own = semaphoreProvider("business-key", "AUTOBLITZ");
await own.send("+639171234567", "Hello from the business");
assert.equal(calls.at(-1)!.form.get("apikey"), "business-key", "a business's provider sends with its own key");
assert.equal(calls.at(-1)!.form.get("sendername"), "AUTOBLITZ");
console.log("  ok    a business's own account sends with its own key and sender name");

console.log("\nAll Semaphore checks passed. Nothing was sent.");
