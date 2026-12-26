import type { Host } from "@/lib/host";

/** What CARE keeps about whoever is signed in, as far as Filly needs it. */
export interface CareUser {
  id: string;
  username: string;
  first_name: string;
  last_name: string;
  prefix?: string | null;
  suffix?: string | null;
  profile_picture_url?: string | null;
  role_orgs?: { role: { name: string } }[];
  facilities?: { id: string; name: string }[];
}

export function careUser({ queryClient }: Host) {
  // Filly's own settings are kept under the same key, without a name in them.
  const found = queryClient.getQueriesData<Partial<CareUser>>({
    queryKey: ["currentUser"],
  });
  const user = found.map(([, data]) => data).find((data) => data?.first_name);
  return user as CareUser | undefined;
}

export const fullNameOf = ({
  prefix,
  first_name,
  last_name,
  suffix,
}: CareUser) =>
  [prefix, first_name, last_name, suffix].filter(Boolean).join(" ");
