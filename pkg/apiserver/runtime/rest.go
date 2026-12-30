package runtime

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/smartcat999/game-panel-cloud/pkg/models"
)

func httpStatusForModelError(err error) int {
	switch {
	case errors.Is(err, models.ErrUnauthorized):
		return http.StatusUnauthorized
	case errors.Is(err, models.ErrForbidden):
		return http.StatusForbidden
	case errors.Is(err, models.ErrNotFound):
		return http.StatusNotFound
	case errors.Is(err, models.ErrAlreadyExists), errors.Is(err, models.ErrConflict):
		return http.StatusConflict
	case errors.Is(err, models.ErrBadGateway):
		return http.StatusBadGateway
	case errors.Is(err, models.ErrTooManyRequests):
		return http.StatusTooManyRequests
	default:
		return http.StatusBadRequest
	}
}

func WriteModelError(w http.ResponseWriter, err error) {
	status := httpStatusForModelError(err)
	var coded *models.CodedError
	if errors.As(err, &coded) && coded.Reason != "" {
		WriteCodedError(w, status, coded.Reason, err.Error(), coded.Details)
		return
	}
	WriteError(w, status, err.Error())
}

func WriteJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func WriteError(w http.ResponseWriter, status int, message string) {
	WriteCodedError(w, status, "", message, nil)
}

func WriteCodedError(w http.ResponseWriter, status int, reason, message string, details map[string]string) {
	payload := map[string]any{
		"apiVersion": "v1",
		"kind":       "Status",
		"status":     "Failure",
		"code":       status,
		"message":    message,
	}
	if reason != "" {
		payload["reason"] = reason
	}
	if len(details) > 0 {
		payload["details"] = details
	}
	WriteJSON(w, status, payload)
}
