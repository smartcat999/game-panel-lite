import { readToken } from "@/app/console/lib/session";

/** Navigate to the GamePanel Cloud DST one-click deployment console (or login gate). */
export function deployDstServer(game: "dont-starve-together" | "palworld-dedicated" = "dont-starve-together") {
  const target = `/console?to=new&game=${game}`;
  const token = readToken();
  window.location.href = token ? target : `/login?next=${encodeURIComponent(target)}`;
}
