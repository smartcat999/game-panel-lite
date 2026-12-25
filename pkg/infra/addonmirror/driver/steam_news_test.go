package driver

import "testing"

func TestSteamNewsDedicatedServerBaseAppIDMapping(t *testing.T) {
	cases := []struct {
		serverID int
		wantBase int
		wantURL  string
	}{
		{1110390, 304930, "https://store.steampowered.com/news/app/304930"},
		{1948160, 227300, "https://store.steampowered.com/news/app/227300"},
		{3017310, 2646460, "https://store.steampowered.com/news/app/2646460"},
	}
	for _, tc := range cases {
		if got := SteamNewsAppID(tc.serverID); got != tc.wantBase {
			t.Fatalf("SteamNewsAppID(%d) = %d, want %d", tc.serverID, got, tc.wantBase)
		}
		if gotURL := SteamNewsURL(tc.serverID); gotURL != tc.wantURL {
			t.Fatalf("SteamNewsURL(%d) = %q, want %q", tc.serverID, gotURL, tc.wantURL)
		}
	}
}
