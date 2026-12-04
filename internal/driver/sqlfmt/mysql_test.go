package sqlfmt

import (
	"testing"
	"time"
)

func TestMySQLString_AllSpecialBytes(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"", "''"},
		{"hello", "'hello'"},
		{"a\x00b", `'a\0b'`},
		{"a\nb", `'a\nb'`},
		{"a\rb", `'a\rb'`},
		{"a\x1ab", `'a\Zb'`},
		{`C:\temp\`, `'C:\\temp\\'`},
		{"it's", `'it\'s'`},
		{"\x00\n\r\x1a\\'", `'\0\n\r\Z\\\''`},
	}
	for _, tc := range cases {
		if got := MySQLString(tc.in); got != tc.want {
			t.Errorf("MySQLString(%q) = %s, want %s", tc.in, got, tc.want)
		}
	}
}

func TestMySQLValue(t *testing.T) {
	tsNoNano := time.Date(2026, 5, 1, 12, 30, 45, 0, time.UTC)
	tsWithNano := time.Date(2026, 5, 1, 12, 30, 45, 123000000, time.UTC)

	cases := []struct {
		in   any
		want string
	}{
		{nil, "NULL"},
		{"null", "'null'"},
		{"it's", `'it\'s'`},
		{[]byte{}, "''"},
		{[]byte{0xde, 0xad, 0xbe, 0xef}, "X'DEADBEEF'"},
		{true, "1"},
		{false, "0"},
		{tsNoNano, "'2026-05-01 12:30:45'"},
		{tsWithNano, "'2026-05-01 12:30:45.123'"},
		{int64(42), "42"},
		{float64(3.5), "3.5"},
	}
	for _, tc := range cases {
		if got := MySQLValue(tc.in); got != tc.want {
			t.Errorf("MySQLValue(%#v) = %s, want %s", tc.in, got, tc.want)
		}
	}
}
