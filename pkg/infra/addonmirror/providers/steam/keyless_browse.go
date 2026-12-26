package steam

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

const steamCommunityBrowseURL = "https://steamcommunity.com/workshop/browse/"

var (
	steamSSRScriptRe = regexp.MustCompile(`(?s)<script[^>]*\bid="valve-ssr-data"[^>]*>(.*?)</script>`)
	steamBrowseIDRe  = regexp.MustCompile(`data-publishedfileid="(\d{6,12})"`)
)

type ssrQuery struct {
	QueryKey []json.RawMessage `json:"queryKey"`
	State    struct {
		Data json.RawMessage `json:"data"`
	} `json:"state"`
}

type ssrBrowseData struct {
	CurrentPage int       `json:"current_page"`
	TotalPages  int       `json:"total_pages"`
	TotalCount  int       `json:"total_count"`
	Results     []ssrItem `json:"results"`
}

type ssrItem struct {
	PublishedFileID       string     `json:"publishedfileid"`
	Creator               string     `json:"creator"`
	Title                 string     `json:"title"`
	ShortDescription      string     `json:"short_description"`
	PreviewURL            string     `json:"preview_url"`
	Subscriptions         flexInt64  `json:"subscriptions"`
	LifetimeSubscriptions flexInt64  `json:"lifetime_subscriptions"`
	TimeUpdated           flexInt64  `json:"time_updated"`
	Tags                  []steamTag `json:"tags"`
}

func searchWorkshopKeyless(ctx context.Context, rt driver.Runtime, src driver.Source, params driver.SearchParams) (*driver.Result, error) {
	page := max(params.Page, 1)
	rawKey := fmt.Sprintf("%d|%s|%s|%d|%d", src.SteamAppID, strings.TrimSpace(params.Query), params.Sort, page, params.Limit)
	ck := driver.CacheHashKey("steam:keyless-search", rawKey)
	var cached driver.Result
	if rt.GetCachedJSON(ctx, ck, &cached) {
		return &cached, nil
	}
	browseURL := steamCommunityBrowseURL + "?" + buildKeylessBrowseParams(src.SteamAppID, params).Encode()
	body, err := rt.DoGetBytes(ctx, browseURL)
	if err != nil {
		return nil, err
	}
	html := string(body)
	if res, ok := parseSteamSSRResult(html, src.SteamAppID, params.Limit); ok {
		rt.SetCachedJSON(ctx, ck, *res)
		return res, nil
	}
	return fallbackKeylessLegacyBrowse(ctx, rt, src, html, params.Limit, ck)
}

func buildKeylessBrowseParams(appID int, params driver.SearchParams) url.Values {
	page := max(params.Page, 1)
	q := strings.TrimSpace(params.Query)
	sortParam := keylessSortParam(q, params.Sort)
	v := url.Values{
		"appid":      {strconv.Itoa(appID)},
		"browsesort": {sortParam},
		"actualsort": {sortParam},
		"section":    {"readytouseitems"},
		"p":          {strconv.Itoa(page)},
	}
	if appID == driver.SteamAppCS2 {
		v.Set("requiredtags[0]", "Map")
	}
	if q != "" {
		v.Set("searchtext", q)
	}
	return v
}

func keylessSortParam(query, sort string) string {
	if query != "" {
		return "textsearch"
	}
	switch sort {
	case driver.SortTrend:
		return "trend"
	case driver.SortTopRated:
		return "toprated"
	case driver.SortNewest:
		return "mostrecent"
	case driver.SortUpdated:
		return "lastupdated"
	default:
		return "totaluniquesubscribers"
	}
}

func parseSteamSSRResult(html string, appID, limit int) (*driver.Result, bool) {
	m := steamSSRScriptRe.FindStringSubmatch(html)
	if len(m) < 2 {
		return nil, false
	}
	var root struct {
		RenderContext struct {
			QueryData string `json:"queryData"`
		} `json:"renderContext"`
	}
	if json.Unmarshal([]byte(m[1]), &root) != nil || root.RenderContext.QueryData == "" {
		return nil, false
	}
	var qd struct {
		Queries []ssrQuery `json:"queries"`
	}
	if json.Unmarshal([]byte(root.RenderContext.QueryData), &qd) != nil {
		return nil, false
	}
	creators := extractSSRCreators(qd.Queries)
	browse, ok := extractSSRBrowseData(qd.Queries)
	if !ok {
		return nil, false
	}
	return buildSSRResult(browse, creators, appID, limit), true
}

func extractSSRCreators(queries []ssrQuery) map[string]string {
	creators := make(map[string]string, 32)
	for _, q := range queries {
		if len(q.QueryKey) < 2 {
			continue
		}
		var kind, steamID string
		if json.Unmarshal(q.QueryKey[0], &kind) != nil || kind != "PlayerLinkDetails" {
			continue
		}
		if json.Unmarshal(q.QueryKey[1], &steamID) != nil || steamID == "" {
			continue
		}
		var p struct {
			PublicData struct {
				PersonaName string `json:"persona_name"`
			} `json:"public_data"`
		}
		if json.Unmarshal(q.State.Data, &p) == nil && strings.TrimSpace(p.PublicData.PersonaName) != "" {
			creators[steamID] = strings.TrimSpace(p.PublicData.PersonaName)
		}
	}
	return creators
}

func extractSSRBrowseData(queries []ssrQuery) (ssrBrowseData, bool) {
	for _, q := range queries {
		if len(q.QueryKey) == 0 {
			continue
		}
		var kind string
		if json.Unmarshal(q.QueryKey[0], &kind) != nil || kind != "workshop_browse" {
			continue
		}
		var browse ssrBrowseData
		if json.Unmarshal(q.State.Data, &browse) == nil && (browse.TotalPages > 0 || len(browse.Results) > 0 || browse.CurrentPage > 0) {
			return browse, true
		}
	}
	return ssrBrowseData{}, false
}

func buildSSRResult(browse ssrBrowseData, creators map[string]string, appID, limit int) *driver.Result {
	items := make([]driver.Item, 0, len(browse.Results))
	for _, r := range browse.Results {
		if r.PublishedFileID == "" || strings.TrimSpace(r.Title) == "" {
			continue
		}
		items = append(items, mapSSRItem(r, creators[r.Creator], appID))
		if limit > 0 && len(items) >= limit {
			break
		}
	}
	total := browse.TotalCount
	if total < len(items) {
		total = len(items)
	}
	return &driver.Result{Configured: true, Total: total, Items: items}
}

func mapSSRItem(r ssrItem, author string, appID int) driver.Item {
	subs := int64(r.Subscriptions)
	if subs <= 0 {
		subs = int64(r.LifetimeSubscriptions)
	}
	summary := SummarizeText(CleanBBCode(r.ShortDescription), 110)
	item := driver.Item{
		ID:            r.PublishedFileID,
		Title:         strings.TrimSpace(r.Title),
		Summary:       summary,
		Description:   FormatBBCodeMarkdown(r.ShortDescription),
		Author:        strings.TrimSpace(author),
		IconURL:       strings.TrimSpace(r.PreviewURL),
		SourceURL:     "https://steamcommunity.com/sharedfiles/filedetails/?id=" + r.PublishedFileID,
		UpstreamURL:   "https://steamcommunity.com/sharedfiles/filedetails/changelog/" + r.PublishedFileID,
		LatestVersion: "1",
		Downloads:     subs,
		Tags:          extractTags(r.Tags),
	}
	if r.TimeUpdated > 0 {
		item.LatestVersion = strconv.FormatInt(int64(r.TimeUpdated), 10)
		item.UpdatedAt = time.Unix(int64(r.TimeUpdated), 0).UTC().Format(time.RFC3339)
	}
	if appID == driver.SteamAppCS2 {
		item.MapFolders = []string{r.PublishedFileID}
	}
	return item
}

func fallbackKeylessLegacyBrowse(ctx context.Context, rt driver.Runtime, src driver.Source, html string, limit int, cacheKey string) (*driver.Result, error) {
	capLimit := 30
	if limit > 0 && limit < capLimit {
		capLimit = limit
	}
	ids := extractLegacyBrowseIDs(html, capLimit)
	if len(ids) == 0 {
		return &driver.Result{Configured: true, Total: 0, Items: []driver.Item{}}, nil
	}
	items, err := fetchFilesViaRemoteStorage(ctx, rt, rt.SteamEndpoint(src), src.SteamAppID, ids)
	if err != nil {
		return nil, err
	}
	out := driver.Result{Configured: true, Total: len(items), Items: items}
	if len(items) > 0 {
		rt.SetCachedJSON(ctx, cacheKey, out)
	}
	return &out, nil
}

func extractLegacyBrowseIDs(html string, limit int) []string {
	matches := steamBrowseIDRe.FindAllStringSubmatch(html, -1)
	seen := make(map[string]bool, limit)
	ids := make([]string, 0, limit)
	for _, m := range matches {
		if len(m) < 2 || seen[m[1]] {
			continue
		}
		seen[m[1]] = true
		ids = append(ids, m[1])
		if len(ids) >= limit {
			break
		}
	}
	return ids
}
