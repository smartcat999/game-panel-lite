package pkg

import (
	"context"
	"slices"
	"strconv"
	"strings"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	artifactdb "github.com/smartcat999/game-panel-cloud/pkg/repo/registry/artifact"
)

const (
	groupedCategoryGame = "game"
	groupedCategoryMod  = "mod"

	groupedStatusSyncing = "syncing"
	groupedStatusFailed  = "failed"
	groupedStatusReady   = "ready"
)

type groupedCompactEntry struct {
	key        string
	repository string
	packageID  string
	title      string
	rank       int
	sizeBytes  int64
	artNames   []string
	rows       []artifactdb.CompactArtifactRow
}

func (o *operator) listGroupedCachedPackages(ctx context.Context, opts db.ListOptions) (*metav1.List[*registryv1.Package], error) {
	if o.artDB == nil || o.repoDB == nil {
		return emptyPackageList(), nil
	}
	repoMap, err := o.loadRepositoryMap(ctx)
	if err != nil {
		return nil, err
	}
	repoFilter := resolveGroupedRepoScope(opts.FieldSelector)
	compactRows, err := o.artDB.ListCompactActive(ctx, repoFilter)
	if err != nil {
		return nil, err
	}
	titleMap := o.loadPackageTitles(ctx, repoFilter)
	entries := buildCompactGroupedEntries(compactRows, repoMap, titleMap, opts.FieldSelector)
	sortCompactEntries(entries)

	total := len(entries)
	pageEntries, cont := sliceCompactEntries(entries, opts)
	items, err := o.hydrateGroupedPage(ctx, pageEntries, repoMap)
	if err != nil {
		return nil, err
	}
	return &metav1.List[*registryv1.Package]{
		TypeMeta: metav1.TypeMeta{APIVersion: registryv1.GroupVersion, Kind: "PackageList"},
		Metadata: metav1.ListMeta{Continue: cont, TotalCount: total},
		Items:    items,
	}, nil
}

func emptyPackageList() *metav1.List[*registryv1.Package] {
	return &metav1.List[*registryv1.Package]{
		TypeMeta: metav1.TypeMeta{APIVersion: registryv1.GroupVersion, Kind: "PackageList"},
		Items:    []*registryv1.Package{},
	}
}

func resolveGroupedRepoScope(sel map[string]string) []string {
	if single := strings.TrimSpace(sel["repository"]); single != "" {
		return []string{single}
	}
	raw := strings.TrimSpace(sel["repositories"])
	if raw == "" {
		return nil
	}
	out := make([]string, 0, 4)
	for _, part := range strings.Split(raw, ",") {
		if v := strings.TrimSpace(part); v != "" {
			out = append(out, v)
		}
	}
	return out
}

func (o *operator) loadRepositoryMap(ctx context.Context) (map[string]*registryv1.Repository, error) {
	repoList, err := o.repoDB.List(ctx, db.ListOptions{SkipTotalCount: true})
	if err != nil {
		return nil, err
	}
	out := make(map[string]*registryv1.Repository, len(repoList.Items))
	for _, r := range repoList.Items {
		if r != nil {
			out[r.Metadata.Name] = r
		}
	}
	return out, nil
}

func (o *operator) loadPackageTitles(ctx context.Context, repos []string) map[string]string {
	if o.db == nil {
		return nil
	}
	titles, err := o.db.ListTitleIndex(ctx, repos)
	if err != nil {
		return nil
	}
	return titles
}

func buildCompactGroupedEntries(
	rows []artifactdb.CompactArtifactRow,
	repoMap map[string]*registryv1.Repository,
	titleMap map[string]string,
	sel map[string]string,
) []groupedCompactEntry {
	grouped := make(map[string][]artifactdb.CompactArtifactRow)
	for _, r := range rows {
		key := r.Repository + "." + r.Package
		grouped[key] = append(grouped[key], r)
	}
	category := strings.ToLower(strings.TrimSpace(sel["category"]))
	status := strings.ToLower(strings.TrimSpace(sel["status"]))
	query := strings.ToLower(strings.TrimSpace(sel["q"]))

	entries := make([]groupedCompactEntry, 0, len(grouped))
	for key, groupRows := range grouped {
		sortCompactRows(groupRows)
		primary := groupRows[0]
		repoObj := repoMap[primary.Repository]
		if !matchesCategoryFilter(repoObj, category) {
			continue
		}
		rank := compactPhaseRank(groupRows)
		if !matchesStatusFilter(rank, status) {
			continue
		}
		title := strings.TrimSpace(titleMap[key])
		if title == "" {
			title = primary.Package
		}
		if query != "" && !matchesCompactSearch(title, primary, repoObj, groupRows, query) {
			continue
		}
		artNames := make([]string, len(groupRows))
		for i, r := range groupRows {
			artNames[i] = r.Name
		}
		entries = append(entries, groupedCompactEntry{
			key:        key,
			repository: primary.Repository,
			packageID:  primary.Package,
			title:      title,
			rank:       rank,
			sizeBytes:  deduplicatedCompactSize(groupRows),
			artNames:   artNames,
			rows:       groupRows,
		})
	}
	return entries
}

func sortCompactRows(list []artifactdb.CompactArtifactRow) {
	slices.SortStableFunc(list, func(a, b artifactdb.CompactArtifactRow) int {
		ra, rb := artifactSortRank(registryv1.ArtifactPhase(a.Phase)), artifactSortRank(registryv1.ArtifactPhase(b.Phase))
		if ra != rb {
			return ra - rb
		}
		if b.CreatedAt.After(a.CreatedAt) {
			return 1
		}
		if a.CreatedAt.After(b.CreatedAt) {
			return -1
		}
		return strings.Compare(a.Name, b.Name)
	})
}

func artifactSortRank(phase registryv1.ArtifactPhase) int {
	switch phase {
	case registryv1.ArtifactPhasePending, registryv1.ArtifactPhaseSyncing:
		return 0
	case registryv1.ArtifactPhaseFailed:
		return 1
	default:
		return 2
	}
}

func matchesCategoryFilter(repoObj *registryv1.Repository, category string) bool {
	isGame := repoObj != nil && repoObj.Spec.Format == registryv1.FormatServerPackage
	switch category {
	case groupedCategoryGame:
		return isGame
	case groupedCategoryMod:
		return !isGame
	default:
		return true
	}
}

func compactPhaseRank(rows []artifactdb.CompactArtifactRow) int {
	hasFailed := false
	for _, r := range rows {
		p := registryv1.ArtifactPhase(r.Phase)
		if p == registryv1.ArtifactPhasePending || p == registryv1.ArtifactPhaseSyncing {
			return 0
		}
		if p == registryv1.ArtifactPhaseFailed {
			hasFailed = true
		}
	}
	if hasFailed {
		return 1
	}
	return 2
}

func matchesStatusFilter(rank int, status string) bool {
	switch status {
	case groupedStatusSyncing:
		return rank == 0
	case groupedStatusFailed:
		return rank == 1
	case groupedStatusReady:
		return rank == 2
	default:
		return true
	}
}

func deduplicatedCompactSize(rows []artifactdb.CompactArtifactRow) int64 {
	seen := make(map[string]struct{}, len(rows))
	var total int64
	for _, r := range rows {
		if r.SizeBytes <= 0 {
			continue
		}
		key := r.DigestKey
		if key == "" {
			key = r.Name
		}
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		total += r.SizeBytes
	}
	return total
}

func matchesCompactSearch(title string, primary artifactdb.CompactArtifactRow, repoObj *registryv1.Repository, rows []artifactdb.CompactArtifactRow, q string) bool {
	if strings.Contains(strings.ToLower(title), q) ||
		strings.Contains(strings.ToLower(primary.Package), q) ||
		strings.Contains(strings.ToLower(primary.Repository), q) {
		return true
	}
	if repoObj != nil && strings.Contains(strings.ToLower(repoObj.Spec.DisplayName), q) {
		return true
	}
	for _, r := range rows {
		if strings.Contains(strings.ToLower(r.Version), q) ||
			strings.Contains(strings.ToLower(r.Name), q) {
			return true
		}
	}
	return false
}

func sortCompactEntries(entries []groupedCompactEntry) {
	slices.SortStableFunc(entries, func(a, b groupedCompactEntry) int {
		if a.rank != b.rank {
			return a.rank - b.rank
		}
		if c := strings.Compare(a.repository, b.repository); c != 0 {
			return c
		}
		return strings.Compare(strings.ToLower(a.title), strings.ToLower(b.title))
	})
}

func sliceCompactEntries(entries []groupedCompactEntry, opts db.ListOptions) ([]groupedCompactEntry, string) {
	total := len(entries)
	offset := max(opts.Offset, 0)
	if offset >= total {
		return nil, ""
	}
	end := total
	if opts.Limit > 0 && offset+opts.Limit < end {
		end = offset + opts.Limit
	}
	cont := ""
	if end < total {
		cont = strconv.Itoa(end)
	}
	return entries[offset:end], cont
}

func (o *operator) hydrateGroupedPage(
	ctx context.Context,
	pageEntries []groupedCompactEntry,
	repoMap map[string]*registryv1.Repository,
) ([]*registryv1.Package, error) {
	if len(pageEntries) == 0 {
		return []*registryv1.Package{}, nil
	}
	pkgNames := make([]string, 0, len(pageEntries))
	artNames := make([]string, 0, len(pageEntries)*2)
	for _, e := range pageEntries {
		pkgNames = append(pkgNames, e.key)
		artNames = append(artNames, e.artNames...)
	}
	pkgMap, _ := o.db.ListByNames(ctx, pkgNames)
	fullArts, err := o.artDB.ListByNames(ctx, artNames)
	if err != nil {
		return nil, err
	}
	artByName := make(map[string]*registryv1.Artifact, len(fullArts))
	for _, a := range fullArts {
		if a != nil {
			artByName[a.Metadata.Name] = a
		}
	}
	items := make([]*registryv1.Package, 0, len(pageEntries))
	for _, e := range pageEntries {
		arts := make([]*registryv1.Artifact, 0, len(e.artNames))
		for _, n := range e.artNames {
			if a := artByName[n]; a != nil {
				arts = append(arts, a)
			}
		}
		if len(arts) == 0 {
			continue
		}
		items = append(items, assembleHydratedPackage(e, arts, pkgMap[e.key]))
	}
	o.signGroupedPageIcons(ctx, repoMap, items)
	return items, nil
}

func assembleHydratedPackage(e groupedCompactEntry, arts []*registryv1.Artifact, persisted *registryv1.Package) *registryv1.Package {
	var out registryv1.Package
	if persisted != nil {
		out = *persisted
	} else {
		out = registryv1.Package{
			TypeMeta:      metav1.TypeMeta{APIVersion: registryv1.GroupVersion, Kind: registryv1.KindPackage},
			Metadata:      metav1.ObjectMeta{Name: e.key, CreationTimestamp: arts[0].Metadata.CreationTimestamp},
			Repository:    e.repository,
			Package:       e.packageID,
			Title:         e.title,
			LatestVersion: arts[0].Spec.Version,
		}
	}
	if out.SizeBytes <= 0 {
		out.SizeBytes = e.sizeBytes
	}
	out.CachedArtifacts = arts
	return &out
}

func (o *operator) signGroupedPageIcons(ctx context.Context, repoMap map[string]*registryv1.Repository, items []*registryv1.Package) {
	byRepo := make(map[string][]*registryv1.Package)
	for _, p := range items {
		if p != nil && p.IconURL != "" {
			byRepo[p.Repository] = append(byRepo[p.Repository], p)
		}
	}
	for repoName, sub := range byRepo {
		if repoObj := repoMap[repoName]; repoObj != nil {
			o.signRepoPackageIcons(ctx, repoObj, sub)
		}
	}
}
