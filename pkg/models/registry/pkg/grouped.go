package pkg

import (
	"context"
	"slices"
	"strconv"
	"strings"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
)

const (
	groupedCategoryGame = "game"
	groupedCategoryMod  = "mod"

	groupedStatusSyncing = "syncing"
	groupedStatusFailed  = "failed"
	groupedStatusReady   = "ready"
)

type groupedEntry struct {
	pkg        *registryv1.Package
	rank       int
	repository string
	title      string
}

func (o *operator) listGroupedCachedPackages(ctx context.Context, opts db.ListOptions) (*metav1.List[*registryv1.Package], error) {
	if o.artDB == nil || o.repoDB == nil {
		return emptyPackageList(), nil
	}
	repoMap, err := o.loadRepositoryMap(ctx)
	if err != nil {
		return nil, err
	}
	artList, err := o.artDB.List(ctx, buildGroupedArtifactQuery(opts))
	if err != nil {
		return nil, err
	}
	pkgMap := o.loadPersistedPackageMap(ctx)
	grouped := groupActiveArtifacts(artList.Items)
	entries := buildFilteredGroupedEntries(grouped, repoMap, pkgMap, opts.FieldSelector)
	sortGroupedEntries(entries)

	total := len(entries)
	pageEntries, cont := sliceGroupedEntries(entries, opts)
	items := make([]*registryv1.Package, 0, len(pageEntries))
	for _, e := range pageEntries {
		items = append(items, e.pkg)
	}
	o.signGroupedPageIcons(ctx, repoMap, items)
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

func (o *operator) loadPersistedPackageMap(ctx context.Context) map[string]*registryv1.Package {
	out := make(map[string]*registryv1.Package)
	if o.db == nil {
		return out
	}
	list, err := o.db.List(ctx, db.ListOptions{SkipTotalCount: true})
	if err != nil || list == nil {
		return out
	}
	for _, p := range list.Items {
		if p != nil {
			out[p.Repository+"."+p.Package] = p
		}
	}
	return out
}

func buildGroupedArtifactQuery(opts db.ListOptions) db.ListOptions {
	q := db.ListOptions{SkipTotalCount: true}
	if repo := strings.TrimSpace(opts.FieldSelector["repository"]); repo != "" {
		q.FieldSelector = map[string]string{"spec.repository": repo}
	}
	return q
}

func groupActiveArtifacts(items []*registryv1.Artifact) map[string][]*registryv1.Artifact {
	grouped := make(map[string][]*registryv1.Artifact)
	for _, art := range items {
		if art == nil || art.Metadata.DeletionTimestamp != nil {
			continue
		}
		key := art.Spec.Repository + "." + art.Spec.Package
		grouped[key] = append(grouped[key], art)
	}
	for key, list := range grouped {
		sortGroupArtifacts(list)
		grouped[key] = list
	}
	return grouped
}

func sortGroupArtifacts(list []*registryv1.Artifact) {
	slices.SortStableFunc(list, func(a, b *registryv1.Artifact) int {
		ra, rb := artifactSortRank(a.Status.Phase), artifactSortRank(b.Status.Phase)
		if ra != rb {
			return ra - rb
		}
		if b.Metadata.CreationTimestamp.After(a.Metadata.CreationTimestamp) {
			return 1
		}
		if a.Metadata.CreationTimestamp.After(b.Metadata.CreationTimestamp) {
			return -1
		}
		return strings.Compare(a.Metadata.Name, b.Metadata.Name)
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

func buildFilteredGroupedEntries(
	grouped map[string][]*registryv1.Artifact,
	repoMap map[string]*registryv1.Repository,
	pkgMap map[string]*registryv1.Package,
	sel map[string]string,
) []groupedEntry {
	repoAllow := parseCSVSet(sel["repositories"])
	category := strings.ToLower(strings.TrimSpace(sel["category"]))
	status := strings.ToLower(strings.TrimSpace(sel["status"]))
	query := strings.ToLower(strings.TrimSpace(sel["q"]))

	entries := make([]groupedEntry, 0, len(grouped))
	for key, arts := range grouped {
		primary := arts[0]
		repoName := primary.Spec.Repository
		if len(repoAllow) > 0 && !repoAllow[repoName] {
			continue
		}
		repoObj := repoMap[repoName]
		if !matchesCategoryFilter(repoObj, category) {
			continue
		}
		rank := groupPhaseRank(arts)
		if !matchesStatusFilter(rank, status) {
			continue
		}
		pkgObj := assembleGroupedPackage(key, primary, arts, pkgMap[key])
		if query != "" && !matchesGroupedSearch(pkgObj, repoObj, arts, query) {
			continue
		}
		entries = append(entries, groupedEntry{
			pkg:        pkgObj,
			rank:       rank,
			repository: repoName,
			title:      strings.ToLower(pkgObj.Title),
		})
	}
	return entries
}

func parseCSVSet(raw string) map[string]bool {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil
	}
	out := make(map[string]bool)
	for _, part := range strings.Split(trimmed, ",") {
		if v := strings.TrimSpace(part); v != "" {
			out[v] = true
		}
	}
	return out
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

func groupPhaseRank(arts []*registryv1.Artifact) int {
	hasFailed := false
	for _, a := range arts {
		if a.Status.Phase == registryv1.ArtifactPhasePending || a.Status.Phase == registryv1.ArtifactPhaseSyncing {
			return 0
		}
		if a.Status.Phase == registryv1.ArtifactPhaseFailed {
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

func assembleGroupedPackage(
	key string,
	primary *registryv1.Artifact,
	arts []*registryv1.Artifact,
	persisted *registryv1.Package,
) *registryv1.Package {
	var out registryv1.Package
	if persisted != nil {
		out = *persisted
	} else {
		out = registryv1.Package{
			TypeMeta:      metav1.TypeMeta{APIVersion: registryv1.GroupVersion, Kind: registryv1.KindPackage},
			Metadata:      metav1.ObjectMeta{Name: key, CreationTimestamp: primary.Metadata.CreationTimestamp},
			Repository:    primary.Spec.Repository,
			Package:       primary.Spec.Package,
			Title:         primary.Spec.Package,
			LatestVersion: primary.Spec.Version,
		}
	}
	if out.SizeBytes <= 0 {
		out.SizeBytes = deduplicatedArtifactsSize(arts)
	}
	out.CachedArtifacts = arts
	return &out
}

func deduplicatedArtifactsSize(arts []*registryv1.Artifact) int64 {
	seen := make(map[string]struct{}, len(arts))
	var total int64
	for _, a := range arts {
		var sz int64
		digest := a.Metadata.Name
		if a.Status.Descriptor != nil && a.Status.Descriptor.SizeBytes > 0 {
			sz = a.Status.Descriptor.SizeBytes
			if a.Status.Descriptor.Digest != "" {
				digest = a.Status.Descriptor.Digest
			}
		} else if a.Spec.Descriptor != nil && a.Spec.Descriptor.SizeBytes > 0 {
			sz = a.Spec.Descriptor.SizeBytes
			if a.Spec.Descriptor.Digest != "" {
				digest = a.Spec.Descriptor.Digest
			}
		}
		if sz <= 0 {
			continue
		}
		if _, ok := seen[digest]; ok {
			continue
		}
		seen[digest] = struct{}{}
		total += sz
	}
	return total
}

func matchesGroupedSearch(pkgObj *registryv1.Package, repoObj *registryv1.Repository, arts []*registryv1.Artifact, q string) bool {
	if strings.Contains(strings.ToLower(pkgObj.Title), q) ||
		strings.Contains(strings.ToLower(pkgObj.Package), q) ||
		strings.Contains(strings.ToLower(pkgObj.Repository), q) {
		return true
	}
	if repoObj != nil && strings.Contains(strings.ToLower(repoObj.Spec.DisplayName), q) {
		return true
	}
	for _, a := range arts {
		if strings.Contains(strings.ToLower(a.Spec.Version), q) ||
			strings.Contains(strings.ToLower(a.Metadata.Name), q) {
			return true
		}
	}
	return false
}

func sortGroupedEntries(entries []groupedEntry) {
	slices.SortStableFunc(entries, func(a, b groupedEntry) int {
		if a.rank != b.rank {
			return a.rank - b.rank
		}
		if c := strings.Compare(a.repository, b.repository); c != 0 {
			return c
		}
		return strings.Compare(a.title, b.title)
	})
}

func sliceGroupedEntries(entries []groupedEntry, opts db.ListOptions) ([]groupedEntry, string) {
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
