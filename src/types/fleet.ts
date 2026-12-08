import type { Customer } from "./customers";

export type ServiceSource = "manual" | "booking" | "job-order";

/** One line of a vehicle's service history. */
export interface ServiceRecord {
  ref: string;
  vehicleRef: string;
  /** ISO 8601. */
  performedAt: string;
  /** "Aug 24, 2026" */
  day: string;
  /** Null when nobody read the odometer at the time. */
  odometerKm: number | null;
  work: string;
  source: ServiceSource;
  /** Set when the record mirrors a completed booking. */
  bookingRef: string | null;
}

/**
 * Stored shape. A `source: "booking"` record is written and removed by the
 * booking it mirrors, so completing and reopening a booking can never leave a
 * stray or doubled history line.
 */
export interface ServiceRecordDocument {
  businessId: string;
  ref: string;
  vehicleRef: string;
  performedAt: Date;
  odometerKm: number | null;
  work: string;
  source: ServiceSource;
  bookingRef?: string;
  /** Set when the record is a finished job order. One record per job order. */
  jobOrderRef?: string;
  createdAt: Date;
}

export type ServiceDueStatus = "Overdue" | "Due soon" | "OK" | "No service on record";

export type ServiceDueFilter = "All" | ServiceDueStatus;

/**
 * When the next service falls due, on each basis separately. A basis the data
 * cannot support stays null rather than being estimated: a due date made up
 * from a guessed mileage would be worse than no date.
 */
export interface ServiceDue {
  status: ServiceDueStatus;
  /** ISO 8601, from the last service date plus the interval in months. */
  dueAt: string | null;
  /** "Mar 02, 2027" */
  dueDay: string | null;
  /** Whole days from today; negative when overdue. */
  daysLeft: number | null;
  /** The odometer reading at which the next service is due. */
  dueKm: number | null;
  /** Kilometres left from the latest reading; negative when overdue. */
  kmLeft: number | null;
}

/** A vehicle as the screens receive it, with its owner and schedule resolved. */
export interface Vehicle {
  ref: string;
  customerRef: string;
  owner: Customer | null;
  plate: string;
  make: string;
  model: string;
  year: number | null;
  colour: string;
  odometerKm: number | null;
  /** "Aug 24, 2026", when the odometer was last read. */
  odometerDay: string | null;
  intervalMonths: number;
  /** Set when the schedule is in days or weeks; it then wins over the months. */
  intervalDays: number | null;
  intervalKm: number;
  notes: string;
  lastService: ServiceRecord | null;
  due: ServiceDue;
}

/** Stored shape. */
export interface VehicleDocument {
  businessId: string;
  ref: string;
  customerRef: string;
  plate: string;
  /** Letters and digits only, upper case. What uniqueness is enforced on. */
  plateKey: string;
  make: string;
  model: string;
  year: number | null;
  colour: string;
  odometerKm: number | null;
  odometerAt: Date | null;
  intervalMonths: number;
  /**
   * Set when the car is serviced every so many days or weeks instead of
   * months; it then wins over `intervalMonths`. Absent or null otherwise.
   */
  intervalDays?: number | null;
  intervalKm: number;
  notes: string;
  createdAt: Date;
}

export interface VehicleInput {
  customerRef: string;
  plate: string;
  make: string;
  model: string;
  year: number | null;
  colour: string;
  odometerKm: number | null;
  intervalMonths: number;
  intervalKm: number;
  notes: string;
}

/** What the New Booking form's vehicle picker needs, and nothing more. */
export interface VehicleOption {
  ref: string;
  plate: string;
  label: string;
  /** The owner. A booking for this car belongs to them. */
  customerRef: string;
  ownerName: string;
  ownerEmail: string;
}
