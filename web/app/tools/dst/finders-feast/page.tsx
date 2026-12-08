import { redirect } from "next/navigation";
import { LATEST_FINDERS_FEAST_HREF } from "../_lib/events";

/** Evergreen short alias that always forwards to the latest Finder's Feast edition. */
export default function FindersFeastLatestRedirectPage() {
  redirect(LATEST_FINDERS_FEAST_HREF);
}
