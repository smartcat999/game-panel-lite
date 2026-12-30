package runtime

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/models"
)

func TestWriteModelErrorEmitsStructuredReasonAndDetails(t *testing.T) {
	rec := httptest.NewRecorder()
	err := models.NewCodedError(
		models.ErrConflict,
		models.ReasonUsernameTaken,
		`username "alex" is already taken`,
	).WithDetails(map[string]string{"username": "alex"})
	WriteModelError(rec, err)

	if rec.Code != http.StatusConflict {
		t.Fatalf("expected 409, got %d", rec.Code)
	}
	var got struct {
		Status  string            `json:"status"`
		Code    int               `json:"code"`
		Reason  string            `json:"reason"`
		Message string            `json:"message"`
		Details map[string]string `json:"details"`
	}
	if decErr := json.Unmarshal(rec.Body.Bytes(), &got); decErr != nil {
		t.Fatalf("decode failed: %v", decErr)
	}
	if got.Reason != models.ReasonUsernameTaken || got.Details["username"] != "alex" {
		t.Fatalf("unexpected status payload: %+v", got)
	}
}
