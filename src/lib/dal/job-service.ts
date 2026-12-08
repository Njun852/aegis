import "server-only";

import { DEFAULT_INTERVAL_KM, DEFAULT_INTERVAL_MONTHS } from "@/lib/fleet";
import { findCustomer } from "./customers";
import { createVehicle, findVehicleByPlate, findVehicleOption, syncJobOrderService } from "./fleet";
import { logJobEvent } from "./job-orders";
import { describeNextReminder, retireRemindersForServicedCar } from "./text-blast";
import { tenantScope } from "./tenant";
import type { JobOrderDocument } from "@/types";

/**
 * A finished job order goes into its car's service history (8 Dec 2026), so
 * the car's next due date, and the Text Blast reminder worked out from it,
 * start again from the day of the job.
 *
 * Kept apart from `./job-orders.ts` and `./job-finish.ts`, like
 * `./job-customers.ts`, so those do not import Fleet and Text Blast.
 */
const jobOrders = () => tenantScope<JobOrderDocument>("jobOrders");

/** "Change oil, Replace brake pads, and 3 more" */
function workDone(job: JobOrderDocument): string {
  const names = job.lines.map((line) => line.description.trim()).filter(Boolean);
  if (names.length === 0) return job.ref;
  const shown = names.slice(0, 3).join(", ");
  const text = names.length > 3 ? `${shown}, and ${names.length - 3} more` : shown;
  return `${job.ref}: ${text}`.slice(0, 300);
}

/**
 * Records the finished job against its car, adding the car to the customer's
 * profile when it is not on file yet. Never throws: the sale is already in
 * Finance, and the job must not read as failed because the history could not
 * be written. Returns what happened, in words, or null when there was nothing
 * to do.
 *
 * `options.reminders` is whether the business has Text Blast.
 */
export async function recordJobService(
  jobOrderRef: string,
  saleDate: string,
  options: { businessId: string; reminders: boolean },
): Promise<string | null> {
  try {
    const job = await (await jobOrders()).findOne({ ref: jobOrderRef });
    if (!job || job.status !== "Completed") return null;
    const plate = job.vehicle.plate.trim();

    let vehicle =
      (job.vehicle.vehicleRef ? await findVehicleOption(job.vehicle.vehicleRef) : null) ??
      (plate ? await findVehicleByPlate(plate) : null);
    let added = false;

    if (!vehicle) {
      const owner = job.billTo.customerRef ? await findCustomer(job.billTo.customerRef) : null;
      if (!plate || !owner) {
        const note = !plate
          ? "Not added to the service history: the job order has no plate."
          : "Not added to the service history: the customer is not in CRM, so the car has no owner to go under.";
        await logJobEvent(jobOrderRef, "finished", note);
        return note;
      }
      const vehicleRef = await createVehicle({
        customerRef: owner.ref,
        plate,
        make: job.vehicle.makeModel.trim(),
        model: "",
        year: null,
        colour: "",
        odometerKm: job.vehicle.odometerKm,
        intervalMonths: DEFAULT_INTERVAL_MONTHS,
        intervalKm: DEFAULT_INTERVAL_KM,
        notes: `Added from ${jobOrderRef}.`,
      });
      vehicle = await findVehicleOption(vehicleRef);
      added = true;
      if (!vehicle) return null;
    }

    // Midday in Manila, so the date reads the same in every timezone.
    const performedAt = new Date(`${saleDate}T12:00:00+08:00`);
    await syncJobOrderService({
      jobOrderRef,
      vehicleRef: vehicle.ref,
      performedAt,
      odometerKm: job.vehicle.odometerKm,
      work: workDone(job),
    });

    let note = `${added ? `${vehicle.plate} added to ${vehicle.ownerName || "the customer"}'s cars and its` : `${vehicle.plate}'s`} service history updated.`;
    if (options.reminders) {
      // The car was just serviced: a reminder written for the old due date and not sent yet would be wrong now.
      await retireRemindersForServicedCar(options.businessId, vehicle.ref, `Serviced on ${jobOrderRef} before it was sent`);
      const next = await describeNextReminder(options.businessId, vehicle.ref);
      if (next) note += ` ${next}`;
    }
    await logJobEvent(jobOrderRef, "finished", note);
    return note;
  } catch (error) {
    console.error(`[job-service] ${jobOrderRef} could not be added to the service history`, error);
    return "The car's service history could not be updated. Its next reminder still counts from the last service on file.";
  }
}
