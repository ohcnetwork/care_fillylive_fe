import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";

import { callCare } from "@/lib/care";
import type { Config } from "@/lib/config";
import { type Choices, settingsOf } from "@/lib/settings";
import { createStore } from "@/lib/store";

/** The name of Filly Live's settings among the user's preferences in CARE. */
const PREFERENCE = "fillylive";
/** Below CARE's own key for the user, so signing out clears it too. */
const QUERY_KEY = ["currentUser", PREFERENCE];

/** The site's setup. CARE gives it to the part of Filly that is always there. */
export const site = createStore<{ config: Config | null }>({ config: null });

/** Shown everywhere at once, while CARE still saves them. */
const unsaved = createStore<{ changes: Choices }>({ changes: {} });

interface User {
  id: string;
  username: string;
  choices: Choices;
}

async function readUser({ signal }: { signal: AbortSignal }): Promise<User> {
  const response = await callCare("/api/v1/users/getcurrentuser/", { signal });
  // CARE asks once more while it signs someone out. That is no problem to show.
  if (!response.ok)
    throw Object.assign(new Error("Filly's settings could not be read"), {
      silent: [401, 403].includes(response.status),
    });
  const { id, username, preferences } = (await response.json()) as {
    id: string;
    username: string;
    preferences?: Record<string, Choices>;
  };
  return { id, username, choices: preferences?.[PREFERENCE] ?? {} };
}

/** Takes these back out of what is unsaved, unless they changed once more. */
function settle(change: Choices) {
  const left = Object.entries(unsaved.get().changes).filter(
    ([key, choice]) => change[key as keyof Choices] !== choice,
  );
  unsaved.set({ changes: Object.fromEntries(left) });
}

/**
 * What applies to the clinician who is signed in, and how to change it.
 * `settings` is null until it is known, so Filly never acts on looser ones
 * meanwhile.
 */
export function useSettings({ enabled = true } = {}) {
  const { config } = site.use();
  const { changes } = unsaved.use();
  const { data: user } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: readUser,
    enabled,
  });
  const queryClient = useQueryClient();
  const { mutate, isError } = useMutation({
    // One after another, because CARE keeps all of them as one value.
    scope: { id: "fillylive-settings" },
    mutationFn: async (change: Choices) => {
      const user = queryClient.getQueryData<User>(QUERY_KEY);
      const value = { ...user?.choices, ...change };
      const response = await callCare("/api/v1/users/set_preferences/", {
        method: "POST",
        body: JSON.stringify({ preference: PREFERENCE, version: "1", value }),
      });
      if (!response.ok) throw new Error("Filly's settings could not be saved");
      // An answer from before the change would undo it here.
      await queryClient.cancelQueries({ queryKey: QUERY_KEY });
      queryClient.setQueryData<User>(
        QUERY_KEY,
        (user) => user && { ...user, choices: value },
      );
    },
    onSettled: (_, __, change) => settle(change),
  });

  const change = (choice: Choices) => {
    unsaved.set({ changes: { ...unsaved.get().changes, ...choice } });
    mutate(choice);
  };
  const settings = useMemo(
    () =>
      config && user
        ? settingsOf(config, { ...user.choices, ...changes })
        : null,
    [config, user, changes],
  );
  return { config, settings, user, change, isError };
}
