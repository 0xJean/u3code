import { createFileRoute } from "@tanstack/react-router";

import { CockpitPage } from "../components/cockpit/CockpitPage";
import { validateCockpitRouteSearch } from "../state/cockpitBridgeStore";

export const Route = createFileRoute("/_chat/cockpit")({
  validateSearch: (search) => validateCockpitRouteSearch(search),
  component: CockpitPage,
});
