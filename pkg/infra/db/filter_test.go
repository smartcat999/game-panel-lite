package db

import "testing"

func TestWildcardToSQLLikeEscapesBackslashAndWildcards(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{in: "foo*", want: "foo%"},
		{in: "100%_done", want: `100\%\_done`},
		{in: `trailing\`, want: `trailing\\`},
		{in: `a\b*c%d_e`, want: `a\\b%c\%d\_e`},
	}
	for _, tc := range cases {
		if got := WildcardToSQLLike(tc.in); got != tc.want {
			t.Fatalf("WildcardToSQLLike(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}
