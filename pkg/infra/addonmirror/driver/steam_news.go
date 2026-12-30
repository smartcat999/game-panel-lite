package driver

import (
	"fmt"
	"strconv"
	"strings"
)

const (
	newsURLPrefix     = "https://store.steampowered.com/news/app/"
	newsURLHTTPPrefix = "http://store.steampowered.com/news/app/"
)

var dedicatedServerBaseAppIDs = map[int]int{
	SteamServerAppPalworld:           SteamAppPalworld,
	SteamServerAppProjectZomboid:     SteamAppProjectZomboid,
	SteamServerAppDontStarveTogether: SteamAppDontStarveTogether,
	SteamServerAppSevenDaysToDie:     SteamAppSevenDaysToDie,
	896660:                           892970,                // Valheim Dedicated Server -> Valheim
	258550:                           252490,                // Rust Dedicated Server -> Rust
	1690800:                          526870,                // Satisfactory Dedicated Server -> Satisfactory
	2278520:                          1203620,               // Enshrouded Dedicated Server -> Enshrouded
	1829350:                          1604030,               // V Rising Dedicated Server -> V Rising
	2465200:                          1326470,               // Sons Of The Forest Dedicated Server -> Sons Of The Forest
	1963720:                          1621690,               // Core Keeper Dedicated Server -> Core Keeper
	376030:                           SteamAppARK,           // ARK: Survival Evolved Dedicated Server -> ARK: Survival Evolved
	2430930:                          2399830,               // ARK: Survival Ascended Dedicated Server -> ARK: Survival Ascended
	740:                              SteamAppCS2,           // Counter-Strike Dedicated Server -> Counter-Strike 2
	SteamServerAppCS16:               SteamAppCS16,          // Half-Life Dedicated Server -> Counter-Strike 1.6
	222860:                           SteamAppLeft4Dead2,    // Left 4 Dead 2 Dedicated Server -> Left 4 Dead 2
	232250:                           440,                   // Team Fortress 2 Dedicated Server -> Team Fortress 2
	4020:                             SteamAppGMod,          // Garry's Mod Dedicated Server -> Garry's Mod
	1110390:                          SteamAppUnturned,      // Unturned Dedicated Server -> Unturned
	1948160:                          227300,                // Euro Truck Simulator 2 Dedicated Server -> Euro Truck Simulator 2
	3017300:                          SteamAppSoulmask,      // Soulmask Dedicated Server (Linux) -> Soulmask
	3017310:                          SteamAppSoulmask,      // Soulmask Dedicated Server (Windows) -> Soulmask
	1169370:                          SteamAppNecesse,       // Necesse Dedicated Server -> Necesse
	2857200:                          SteamAppAbioticFactor, // Abiotic Factor Dedicated Server -> Abiotic Factor
	443030:                           SteamAppConanExiles,   // Conan Exiles Dedicated Server -> Conan Exiles
	739590:                           382310,                // Eco Dedicated Server -> Eco
	1026340:                          602960,                // Barotrauma Dedicated Server -> Barotrauma
	2089300:                          1149460,               // Icarus Dedicated Server -> Icarus
	3792580:                          513710,                // SCUM Dedicated Server -> SCUM
	2239530:                          270880,                // American Truck Simulator Dedicated Server -> American Truck Simulator
	1874900:                          1874880,               // Arma Reforger Dedicated Server -> Arma Reforger
	533830:                           SteamAppStarbound,     // Starbound Dedicated Server -> Starbound
	223350:                           SteamAppDayZ,          // DayZ Dedicated Server -> DayZ
	233780:                           SteamAppArma3,         // Arma 3 Dedicated Server -> Arma 3
}

// SteamNewsAppID maps a Steam dedicated server tool AppID to its public base game AppID.
func SteamNewsAppID(appID int) int {
	if base, ok := dedicatedServerBaseAppIDs[appID]; ok && base > 0 {
		return base
	}
	return appID
}

// SteamNewsURL returns the official Steam News Hub URL for the game associated with appID.
func SteamNewsURL(appID int) string {
	if appID <= 0 {
		return ""
	}
	return fmt.Sprintf("%s%d", newsURLPrefix, SteamNewsAppID(appID))
}

// SteamNewsURLFromString parses a decimal Steam AppID string and returns its Steam News Hub URL.
func SteamNewsURLFromString(rawAppID string) string {
	id, err := strconv.Atoi(strings.TrimSpace(rawAppID))
	if err != nil || id <= 0 {
		return ""
	}
	return SteamNewsURL(id)
}

// NormalizeSteamNewsURL rewrites dedicated-server Steam News URLs to the base game's News Hub URL.
func NormalizeSteamNewsURL(raw string) string {
	trimmed := strings.TrimSpace(raw)
	rest := ""
	switch {
	case strings.HasPrefix(trimmed, newsURLPrefix):
		rest = strings.TrimPrefix(trimmed, newsURLPrefix)
	case strings.HasPrefix(trimmed, newsURLHTTPPrefix):
		rest = strings.TrimPrefix(trimmed, newsURLHTTPPrefix)
	default:
		return trimmed
	}
	id, suffix, ok := splitLeadingPositiveInt(rest)
	if !ok {
		return trimmed
	}
	return fmt.Sprintf("%s%d%s", newsURLPrefix, SteamNewsAppID(id), suffix)
}

func splitLeadingPositiveInt(s string) (int, string, bool) {
	i := 0
	for i < len(s) && s[i] >= '0' && s[i] <= '9' {
		i++
	}
	if i == 0 {
		return 0, "", false
	}
	if i < len(s) && s[i] != '/' && s[i] != '?' && s[i] != '#' {
		return 0, "", false
	}
	id, err := strconv.Atoi(s[:i])
	if err != nil || id <= 0 {
		return 0, "", false
	}
	return id, s[i:], true
}
