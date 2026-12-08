import { redirect } from "next/navigation";
import { LATEST_FINDERS_FEAST_HREF } from "../dst/_lib/events";

/** Legacy route alias preserved for older bookmarks and links. */
export default function LegacyFindersFeastRedirectPage() {
  redirect(LATEST_FINDERS_FEAST_HREF);
}
