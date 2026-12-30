package user

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/request"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	"github.com/smartcat999/game-panel-cloud/pkg/models"
	"github.com/smartcat999/game-panel-cloud/pkg/models/iam/authcode"
	usermodel "github.com/smartcat999/game-panel-cloud/pkg/models/iam/user"
)

type handler struct {
	op       usermodel.Operator
	authCode authcode.Operator
	mq       mq.Interface
}

func newHandler(op usermodel.Operator, ac authcode.Operator, bus ...mq.Interface) *handler {
	var q mq.Interface
	if len(bus) > 0 {
		q = bus[0]
	}
	return &handler{op: op, authCode: ac, mq: q}
}

func (h *handler) ListUsers(w http.ResponseWriter, r *http.Request) {
	opts, err := apiruntime.ParseListOptions(r)
	if err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	if apiruntime.IsWatchRequest(r) {
		apiruntime.ServeWatch(w, r, h.mq, mq.TopicUser, "", "", opts, func(ctx context.Context, _, name string) (*iamv1.User, error) {
			return h.op.Get(ctx, name)
		}, apiruntime.WithWatchSource(h.op))
		return
	}
	list, err := h.op.List(r.Context(), opts)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, list)
}

func (h *handler) CreateUser(w http.ResponseWriter, r *http.Request) {
	var user iamv1.User
	if err := json.NewDecoder(r.Body).Decode(&user); err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	userInfo, ok := request.UserFrom(r.Context())
	if !ok || userInfo.IsAnonymous() {
		if err := h.prepareAnonymousSelfRegister(r.Context(), &user); err != nil {
			apiruntime.WriteModelError(w, err)
			return
		}
	}
	user.Spec.VerificationCode = ""
	user.Spec.ReauthToken = ""
	created, err := h.op.Create(r.Context(), &user)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	request.SetAuditResourceName(r.Context(), created.Metadata.Name)
	apiruntime.WriteJSON(w, http.StatusCreated, sanitizeUser(created))
}

func (h *handler) prepareAnonymousSelfRegister(ctx context.Context, user *iamv1.User) error {
	cfg := config.Get()
	if strings.EqualFold(strings.TrimSpace(cfg.Edition), config.EditionLite) || !cfg.Mail.AllowSelfRegister {
		return usermodel.ErrSelfRegisterDisabled
	}
	user.Metadata.Labels = nil
	user.Metadata.Annotations = nil
	user.Metadata.Finalizers = nil
	user.Spec.PasswordHash = ""
	user.Spec.CurrentPassword = ""
	user.Spec.State = iamv1.UserStateActive
	if len(user.Spec.Password) < usermodel.MinPasswordLength {
		return usermodel.ErrPasswordTooShort
	}
	if err := user.Validate(); err != nil {
		return err
	}
	if existing, err := h.op.Get(ctx, user.Metadata.Name); err == nil && existing != nil {
		return models.NewCodedError(models.ErrConflict, models.ReasonUsernameTaken, fmt.Sprintf("username %q is already taken", user.Metadata.Name)).
			WithDetails(map[string]string{"username": user.Metadata.Name})
	}
	if cfg.Mail.IsConfigured() {
		if h.authCode == nil {
			return usermodel.ErrSelfRegisterDisabled
		}
		return h.authCode.VerifyAndConsume(ctx, iamv1.VerificationPurposeRegister, user.Spec.Email, user.Spec.VerificationCode)
	}
	return nil
}

func (h *handler) GetUser(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	u, err := h.op.Get(r.Context(), name)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, u)
}

func (h *handler) UpdateUser(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	var incoming iamv1.User
	if err := json.NewDecoder(r.Body).Decode(&incoming); err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	userInfo, hasUser := request.UserFrom(r.Context())
	var consumeToken string
	if hasUser && isSelfOrOwnerEdge(userInfo, name) {
		current, err := h.op.Get(r.Context(), name)
		if err != nil {
			apiruntime.WriteModelError(w, err)
			return
		}
		incoming.Spec.State = current.Spec.State
		incoming.Spec.PasswordHash = ""
		if userInfo.Kind == iamv1.SubjectKindEdgeNode {
			incoming.Spec.Password = ""
			incoming.Spec.CurrentPassword = ""
		}
		consumeToken, err = h.verifySelfEmailChange(r.Context(), name, current, &incoming)
		if err != nil {
			apiruntime.WriteModelError(w, err)
			return
		}
	}
	incoming.Spec.ReauthToken = ""
	incoming.Spec.VerificationCode = ""
	updated, err := h.op.Update(r.Context(), name, &incoming)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	if consumeToken != "" && h.authCode != nil {
		_ = h.authCode.ConsumeReauth(r.Context(), name, consumeToken)
	}
	apiruntime.WriteJSON(w, http.StatusOK, sanitizeUser(updated))
}

func (h *handler) PatchUser(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	current, err := h.op.Get(r.Context(), name)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	origState := current.Spec.State
	origEmail := current.Spec.Email
	patched, err := apiruntime.ApplyMergePatch(r, current)
	if err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	var consumeToken string
	if userInfo, ok := request.UserFrom(r.Context()); ok && isSelfOrOwnerEdge(userInfo, name) {
		patched.Spec.State = origState
		patched.Spec.PasswordHash = ""
		if userInfo.Kind == iamv1.SubjectKindEdgeNode {
			patched.Spec.Password = ""
			patched.Spec.CurrentPassword = ""
		}
		prev := &iamv1.User{Spec: iamv1.UserSpec{Email: origEmail}}
		consumeToken, err = h.verifySelfEmailChange(r.Context(), name, prev, patched)
		if err != nil {
			apiruntime.WriteModelError(w, err)
			return
		}
	}
	patched.Spec.ReauthToken = ""
	patched.Spec.VerificationCode = ""
	updated, err := h.op.Update(r.Context(), name, patched)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	if consumeToken != "" && h.authCode != nil {
		_ = h.authCode.ConsumeReauth(r.Context(), name, consumeToken)
	}
	apiruntime.WriteJSON(w, http.StatusOK, sanitizeUser(updated))
}

func isSelfOrOwnerEdge(u request.UserInfo, targetName string) bool {
	return u.Name == targetName || (u.Kind == iamv1.SubjectKindEdgeNode && u.OwnerUser == targetName)
}

func (h *handler) verifySelfEmailChange(ctx context.Context, targetName string, current, incoming *iamv1.User) (string, error) {
	oldEmail := strings.TrimSpace(current.Spec.Email)
	newEmail := strings.TrimSpace(incoming.Spec.Email)
	if strings.EqualFold(oldEmail, newEmail) {
		return "", nil
	}
	if newEmail == "" || !strings.Contains(newEmail, "@") {
		return "", models.NewCodedError(models.ErrBadRequest, models.ReasonInvalidEmail, "email must be a valid email address")
	}
	if h.authCode == nil {
		return "", models.NewCodedError(models.ErrBadGateway, models.ReasonVerificationUnavailable, "verification service is unavailable")
	}
	token := strings.TrimSpace(incoming.Spec.ReauthToken)
	if err := h.authCode.VerifyReauth(ctx, targetName, token); err != nil {
		return "", err
	}
	if config.Get().Mail.IsConfigured() {
		if err := h.authCode.VerifyAndConsume(ctx, iamv1.VerificationPurposeChangeEmail, newEmail, incoming.Spec.VerificationCode); err != nil {
			return "", err
		}
	}
	return token, nil
}

func sanitizeUser(u *iamv1.User) *iamv1.User {
	if u == nil {
		return nil
	}
	cloned := *u
	cloned.Spec.CurrentPassword = ""
	cloned.Spec.Password = ""
	cloned.Spec.PasswordHash = ""
	cloned.Spec.VerificationCode = ""
	cloned.Spec.ReauthToken = ""
	return &cloned
}

func (h *handler) UpdateUserStatus(w http.ResponseWriter, r *http.Request) {
	var incoming iamv1.User
	if err := json.NewDecoder(r.Body).Decode(&incoming); err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	updated, err := h.op.UpdateStatus(r.Context(), r.PathValue("name"), &incoming)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, updated)
}

func (h *handler) DeleteUser(w http.ResponseWriter, r *http.Request) {
	if err := h.op.Delete(r.Context(), r.PathValue("name")); err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	w.WriteHeader(http.StatusAccepted)
}

func (h *handler) ListUserMessages(w http.ResponseWriter, r *http.Request) {
	list, err := h.op.ListMessages(r.Context(), r.PathValue("name"))
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, list)
}

func (h *handler) MutateUserMessages(w http.ResponseWriter, r *http.Request) {
	var act iamv1.UserMessageAction
	if err := json.NewDecoder(r.Body).Decode(&act); err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	list, err := h.op.MutateMessages(r.Context(), r.PathValue("name"), &act)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, list)
}
