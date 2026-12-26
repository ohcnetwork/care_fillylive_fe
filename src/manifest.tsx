import { AudioLines } from "lucide-react";

import { FillyLive } from "@/ui/FillyLive";
import { FormBridge } from "@/ui/FormBridge";
import { SettingsPage } from "@/ui/SettingsPage";

/** The parts of care_fe/src/pluginTypes.ts this plugin uses. */
const manifest = {
  plugin: "care_fillylive_fe",
  routes: {
    "/facility/:facilityId/users/:user/filly-live": () => <SettingsPage />,
  },
  extends: [],
  components: { GlobalMount: FillyLive, Scribe: FormBridge },
  navItems: [],
  userNavItems: [
    { name: "Filly Live", url: "filly-live", icon: <AudioLines /> },
  ],
};

export default manifest;
