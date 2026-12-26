import { throwIfInterrupted } from "@/lib/abort";
import { callCare } from "@/lib/care";
import { Problem } from "@/lib/problem";
import { type CareUser, fullNameOf } from "@/lib/user";

/** How many days on to look when there is nothing free. */
const DAYS_ON = 30;
/** For how many days CARE tells at once which ones have something free. */
const DAYS_AT_ONCE = 30;
const LONGEST = 92;

/** From which hour, and until when. */
const PARTS_OF_DAY: Record<string, [number, number]> = {
  morning: [0, 12],
  afternoon: [12, 17],
  evening: [17, 24],
};

interface Slot {
  id: string;
  start_datetime: string;
  end_datetime: string;
  allocated: number;
  availability: { tokens_per_slot: number };
}

/** Someone, a place or a service that takes appointments, as CARE stores it. */
interface Resource {
  resource: { id: string } & (CareUser | { name: string });
  resource_type: "practitioner" | "location" | "healthcare_service";
}

/** What CARE's appointment question holds. */
export interface Booking {
  slot_id?: string;
  note?: string;
  tags?: string[];
  slot_object?: Slot;
  resource_object?: Resource;
}

export interface Wish {
  /** YYYY-MM-DD, or a period of two of them with a slash between. */
  when: string;
  /** HH:MM, or a part of the day. */
  time?: string;
  /** Whom or what it is with. Otherwise as it was, or with the clinician. */
  who?: string;
  note?: string;
}

/** What CARE shows of a person. All there is about one can be too long for it. */
const SHOWN = [
  "id",
  "username",
  "first_name",
  "last_name",
  "prefix",
  "suffix",
  "profile_picture_url",
] as const;

function inShort({ resource, resource_type }: Resource): Resource {
  if ("name" in resource) return { resource, resource_type };
  const shown = SHOWN.map((key) => [key, resource[key] ?? null]);
  return { resource: Object.fromEntries(shown), resource_type };
}

const nameOf = ({ resource }: Resource) =>
  "name" in resource ? resource.name : fullNameOf(resource);

const dayOf = (date: Date) => date.toLocaleDateString("sv");
const timeOf = (moment: string) =>
  new Date(moment).toLocaleTimeString("sv").slice(0, 5);
const inFull = (day: string) =>
  `${new Date(`${day}T00:00`).toLocaleDateString("en", { weekday: "long" })} ${day}`;

function daysAfter(day: string, count: number) {
  const date = new Date(`${day}T00:00`);
  date.setDate(date.getDate() + count);
  return dayOf(date);
}

/** What is booked, in words. */
export function bookedOf({ slot_object, resource_object }: Booking = {}) {
  if (!slot_object) return "";
  const { start_datetime, end_datetime } = slot_object;
  const day = inFull(dayOf(new Date(start_datetime)));
  const time = `${timeOf(start_datetime)} to ${timeOf(end_datetime)}`;
  return `${day}, ${time}${resource_object ? `, with ${nameOf(resource_object)}` : ""}`;
}

/** CARE answers within a second. What they say next waits for this. */
const LOOKUP_MS = 10_000;

async function ask<T>(path: string, signal: AbortSignal, body?: object) {
  const [, facilityId] = /\/facility\/([^/]+)/.exec(location.pathname) ?? [];
  const response = await callCare(`/api/v1/facility/${facilityId}/${path}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(LOOKUP_MS)]),
    ...(body && { method: "POST", body: JSON.stringify(body) }),
  }).catch(() => null);
  throwIfInterrupted(signal);
  // Refused is also how CARE says that someone has no schedule at all.
  if (response?.status === 400) return null;
  if (!response?.ok) throw new Problem("CARE could not look up appointments.");
  return (await response.json()) as T;
}

const TITLES = ["dr", "doctor", "nurse", "mr", "mrs", "ms"];

const wordsIn = (name: string) =>
  (name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(
    (word) => !TITLES.includes(word),
  );

/** Who or what they mean. Never a guess between two. */
async function find(who: string, signal: AbortSignal): Promise<Resource> {
  type Page<T> = { results: T[] } | null;
  type Named = { id: string; name: string };
  const [people, places, services] = await Promise.all([
    ask<{ users: CareUser[] }>("appointments/available_users/", signal),
    ask<Page<Named>>("location/?mode=kind&limit=100", signal),
    ask<Page<Named>>(
      "healthcare_service/?internal_type=scheduling&limit=100",
      signal,
    ),
  ]);
  const all: Resource[] = [
    ...(people?.users ?? []).map((resource) => ({
      resource,
      resource_type: "practitioner" as const,
    })),
    ...(places?.results ?? []).map((resource) => ({
      resource,
      resource_type: "location" as const,
    })),
    ...(services?.results ?? []).map((resource) => ({
      resource,
      resource_type: "healthcare_service" as const,
    })),
  ];
  const said = wordsIn(who);
  const like = all.filter((one) => {
    const words = wordsIn(nameOf(one));
    return said.length > 0 && said.every((word) => words.includes(word));
  });
  const same = like.filter(
    (one) => wordsIn(nameOf(one)).length === said.length,
  );
  const [found, ...others] = same.length ? same : like;
  if (found && !others.length) return found;
  const names = (some: Resource[]) => some.slice(0, 40).map(nameOf).join(", ");
  throw new Problem(
    found
      ? `Several are called ${JSON.stringify(who)}: ${names([found, ...others])}. Ask which one.`
      : `Nobody and nothing called ${JSON.stringify(who)} takes appointments here. If one of these is what they said, take that: ${names(all)}.`,
  );
}

/** The slot at the time they want, or else the nearest: `off` by so many hours. */
function pick(slots: Slot[], time?: string) {
  if (!time) return { slot: slots[0], off: 0 };
  const [from, until] = PARTS_OF_DAY[time.toLowerCase()] ?? [];
  const hourOf = ({ start_datetime }: Slot) => {
    const date = new Date(start_datetime);
    return date.getHours() + date.getMinutes() / 60;
  };
  if (from !== undefined && until !== undefined) {
    const slot = slots.find(
      (one) => hourOf(one) >= from && hourOf(one) < until,
    );
    if (slot) return { slot, off: 0 };
  }
  const [, hours, minutes] = /^(\d{1,2}):(\d\d)$/.exec(time) ?? [];
  const wanted = from ?? Number(hours) + Number(minutes) / 60;
  if (Number.isNaN(wanted))
    throw new Problem(
      "The time has to be HH:MM, or morning, afternoon or evening.",
    );
  const away = (one: Slot) => Math.abs(hourOf(one) - wanted);
  const slot = slots.reduce((best, one) =>
    away(one) < away(best) ? one : best,
  );
  return { slot, off: away(slot) };
}

/**
 * Finds a free slot by asking CARE for them, as its own picker does. Going
 * through that picker day by day takes many steps.
 */
export async function book(
  { when, time, who, note }: Wish,
  current: Booking,
  me: CareUser | undefined,
  signal: AbortSignal,
) {
  const [first, last = first] = when.split("/");
  if (![first, last].every((day) => /^\d{4}-\d\d-\d\d$/.test(day)))
    throw new Problem(
      "It takes a day as YYYY-MM-DD, or a period like 2026-01-05/2026-01-11.",
    );
  if (last < first || last > daysAfter(first, LONGEST))
    throw new Problem(
      `A period goes from its first day to its last, ${LONGEST} days at most.`,
    );
  const today = dayOf(new Date());
  if (last < today) throw new Problem(`${inFull(last)} has passed.`);
  const whom =
    (who && (await find(who, signal))) ||
    current.resource_object ||
    (me && { resource: me, resource_type: "practitioner" as const });
  if (!whom) throw new Problem("Ask whom the appointment is with.");

  const from = first < today ? today : first;
  const resource = {
    resource_type: whom.resource_type,
    resource_id: whom.resource.id,
  };
  const freeDays = async (start: string, end: string) => {
    type Days = Record<string, { total_slots: number; booked_slots: number }>;
    const parts: string[] = [];
    for (let day = start; day <= end; day = daysAfter(day, DAYS_AT_ONCE))
      parts.push(day);
    const days = await Promise.all(
      parts.map((from_date) => {
        const until = daysAfter(from_date, DAYS_AT_ONCE - 1);
        const to_date = until < end ? until : end;
        const body = { ...resource, from_date, to_date };
        return ask<Days>("slots/availability_stats/", signal, body);
      }),
    );
    return days
      .flatMap((some) => Object.entries(some ?? {}))
      .filter(([, { total_slots, booked_slots }]) => total_slots > booked_slots)
      .map(([day]) => day)
      .sort();
  };
  const freeSlots = async (day: string) => {
    const found = await ask<{ results: Slot[] }>(
      "slots/get_slots_for_day/",
      signal,
      { ...resource, day },
    );
    return (found?.results ?? [])
      .filter(
        ({ allocated, availability, end_datetime }) =>
          allocated < availability.tokens_per_slot &&
          new Date(end_datetime) > new Date(),
      )
      .sort((a, b) => a.start_datetime.localeCompare(b.start_datetime));
  };

  let nearest: ReturnType<typeof pick> | undefined;
  for (const day of from === last ? [from] : await freeDays(from, last)) {
    const slots = await freeSlots(day);
    if (!slots.length) continue;
    const found = pick(slots, time);
    if (!nearest || found.off < nearest.off) nearest = found;
    if (!found.off) break;
  }
  if (nearest) {
    const { slot, off } = nearest;
    const booking: Booking = {
      slot_id: slot.id,
      note: note ?? current.note ?? "",
      tags: current.tags ?? [],
      slot_object: slot,
      resource_object: inShort(whom),
    };
    return { booking, isAsAsked: !off };
  }
  const span = from === last ? `on ${inFull(from)}` : "in that period";
  const [next] = await freeDays(daysAfter(last, 1), daysAfter(last, DAYS_ON));
  throw new Problem(
    `${nameOf(whom)} has no free slot ${span}. ${
      next
        ? `The next day with one is ${inFull(next)}. Tell them, and ask whether to take that.`
        : `There is none in the ${DAYS_ON} days after it either. Tell them.`
    }`,
  );
}
