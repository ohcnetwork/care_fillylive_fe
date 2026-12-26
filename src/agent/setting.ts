import type { Host } from "@/lib/host";
import { careUser, fullNameOf } from "@/lib/user";

/** Sweden writes a date the way CARE takes it, and in local time. */
const inFull = (date: Date) =>
  `${date.toLocaleDateString("en", { weekday: "long" })} ${date.toLocaleDateString("sv")}`;

/** Next week is worked out here, because a model easily gets it wrong. */
function momentOf(now: Date) {
  const later = (days: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  const monday = (8 - now.getDay()) % 7 || 7;
  return `It is ${inFull(now)} ${now.toLocaleTimeString("sv").slice(0, 5)}. Tomorrow is ${inFull(later(1))}. Next week is from ${inFull(later(monday))} to ${inFull(later(monday + 6))}.`;
}

/** Who is talking to Filly, where and when. It holds for the whole call. */
export function settingOf(host: Host, facilityId: string) {
  const moment = momentOf(new Date());
  const user = careUser(host);
  if (!user) return moment;
  const roles = new Set(user.role_orgs?.map(({ role }) => role.name));
  const facility = user.facilities?.find(({ id }) => id === facilityId)?.name;
  return [
    `The clinician talking to you is ${fullNameOf(user)}, who is signed in to CARE as ${user.username}${roles.size ? `, with the role ${[...roles].join(" and ")}` : ""}.`,
    '"I", "me" and "my" mean them: their name, their patients, their appointments. When a request needs a person and they name nobody, it is them.',
    facility && `They are working at ${facility}.`,
    moment,
  ]
    .filter(Boolean)
    .join("\n");
}
