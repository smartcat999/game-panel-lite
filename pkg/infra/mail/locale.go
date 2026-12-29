package mail

import (
	"context"
	"strings"
)

const (
	LocaleZH = "zh"
	LocaleEN = "en"
)

type localeContextKey struct{}

// LocaleFromHeader resolves the outbound mail locale from an HTTP Accept-Language header.
// Headers starting with "en" (case-insensitive) select LocaleEN; all others default to LocaleZH.
func LocaleFromHeader(acceptLang string) string {
	return normalizeLocale(acceptLang)
}

// WithLocale attaches the normalized outbound mail locale to ctx.
func WithLocale(ctx context.Context, locale string) context.Context {
	return context.WithValue(ctx, localeContextKey{}, normalizeLocale(locale))
}

// LocaleFromContext returns the outbound mail locale stored on ctx, defaulting to LocaleZH.
func LocaleFromContext(ctx context.Context) string {
	if ctx == nil {
		return LocaleZH
	}
	if v, ok := ctx.Value(localeContextKey{}).(string); ok {
		return normalizeLocale(v)
	}
	return LocaleZH
}

func normalizeLocale(raw string) string {
	if strings.HasPrefix(strings.ToLower(strings.TrimSpace(raw)), LocaleEN) {
		return LocaleEN
	}
	return LocaleZH
}
