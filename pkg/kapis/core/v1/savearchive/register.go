package savearchive

import (
	"net/http"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	savearchivemodel "github.com/smartcat999/game-panel-cloud/pkg/models/core/savearchive"
)

func init() {
	apiruntime.Register("core.gamepanel.io/v1/saves", AddToContainer)
}

func AddToContainer(deps apiruntime.Dependencies, c *apiruntime.Container) {
	op := savearchivemodel.NewOperator(deps.DB, deps.MQ)
	h := newHandler(op)
	ws := apiruntime.NewWebService(corev1.GroupVersion, corev1.KindSaveArchive)

	ws.Route(ws.GET("/saves").To(h.ListAccessibleSaves).
		Doc("List cloud save archives across all workspaces accessible to the caller").WithListOptions().
		Writes(metav1.List[*corev1.SaveArchive]{}).Returns(http.StatusOK, "OK", metav1.List[*corev1.SaveArchive]{}))

	ws.Route(ws.GET("/saves/"+corev1.SubresourceWorkspaces).To(h.ListSaveWorkspaces).
		Doc("List workspaces where the caller is permitted to upload cloud saves").
		Writes(corev1.SaveWorkspaceList{}).Returns(http.StatusOK, "OK", corev1.SaveWorkspaceList{}))

	ws.Route(ws.GET("/tenants/{tenant}/saves").To(h.ListSaves).
		Doc("List tenant-scoped cloud save archives").
		Param(ws.PathParameter("tenant", "Tenant name")).WithListOptions().
		Writes(metav1.List[*corev1.SaveArchive]{}).Returns(http.StatusOK, "OK", metav1.List[*corev1.SaveArchive]{}))

	ws.Route(ws.POST("/tenants/{tenant}/saves").To(h.CreateSave).
		Doc("Create a cloud save archive (presigned S3 upload or promote from an instance backup)").
		Param(ws.PathParameter("tenant", "Tenant name")).
		Reads(corev1.SaveArchive{}).Writes(corev1.SaveArchive{}).Returns(http.StatusCreated, "Created", corev1.SaveArchive{}))

	ws.Route(ws.GET("/tenants/{tenant}/saves/{name}").To(h.GetSave).
		Doc("Get a tenant-scoped cloud save archive by name; pass ?inspect=true to lazily schedule bounded archive inspection when uncached").
		Param(ws.PathParameter("tenant", "Tenant name")).Param(ws.PathParameter("name", "SaveArchive name")).
		Param(ws.QueryParameter("inspect", "When true, trigger lazy bounded background inspection if metadata is not yet cached")).
		Writes(corev1.SaveArchive{}).Returns(http.StatusOK, "OK", corev1.SaveArchive{}))

	ws.Route(ws.POST("/tenants/{tenant}/saves/{name}/"+corev1.SubresourceComplete).To(h.CompleteSave).
		Doc("Finalize a direct S3 upload and settle exact backup quota").
		Param(ws.PathParameter("tenant", "Tenant name")).Param(ws.PathParameter("name", "SaveArchive name")).
		Writes(corev1.SaveArchive{}).Returns(http.StatusOK, "OK", corev1.SaveArchive{}))

	ws.Route(ws.GET("/tenants/{tenant}/saves/{name}/"+corev1.SubresourceDownload).To(h.DownloadSave).
		Doc("Issue a short-lived presigned S3 download URL for a ready cloud save archive").
		Param(ws.PathParameter("tenant", "Tenant name")).Param(ws.PathParameter("name", "SaveArchive name")).
		Writes(corev1.SaveArchive{}).Returns(http.StatusOK, "OK", corev1.SaveArchive{}))

	ws.Route(ws.DELETE("/tenants/{tenant}/saves/{name}").To(h.DeleteSave).
		Doc("Delete a cloud save archive, purge its S3 object, and refund tenant backup quota").
		Param(ws.PathParameter("tenant", "Tenant name")).Param(ws.PathParameter("name", "SaveArchive name")).
		Returns(http.StatusNoContent, "No Content", nil))

	c.Add(ws)
}
