import type { QueryClient } from "@tanstack/react-query";
import type { AnyRouter } from "@tanstack/react-router";
import type { i18n } from "i18next";

/** The parts of CARE this plugin shares, so it can tell what the app is doing. */
export interface Host {
  router: AnyRouter;
  queryClient: QueryClient;
  i18n: i18n;
}
