package mongodb

import (
	"fmt"
	"strings"

	"github.com/kodahq-cloud/db/internal/driver"
)

type shellStmtKind int

const (
	stmtUseDB shellStmtKind = iota
	stmtShow
	stmtRawCommand
	stmtDBMethod
	stmtCollMethod
	stmtReplicaSet
	stmtSharding
	stmtSession
)

type methodCall struct {
	name    string
	argsRaw string
}

type parsedShellStmt struct {
	kind       shellStmtKind
	raw        string
	target     string       // db name for use, show target, or collection name
	calls      []methodCall // chain of method calls
}

// splitMongoShellStatements splits a MongoDB shell script into individual statements
// using the canonical MQL lexer in internal/driver.
func splitMongoShellStatements(script string) []string {
	return driver.SplitMongoStatements(script)
}

func parseMongoStatement(raw string) (*parsedShellStmt, error) {
	s := strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(raw), ";"))
	if s == "" {
		return nil, fmt.Errorf("empty statement")
	}

	lower := strings.ToLower(s)
	if strings.HasPrefix(lower, "use ") || lower == "use" {
		db := strings.TrimSpace(s[3:])
		db = stripSingleOrDoubleQuotes(db)
		if db == "" {
			return nil, fmt.Errorf("syntax error: expected database name after 'use'")
		}
		return &parsedShellStmt{kind: stmtUseDB, raw: s, target: db}, nil
	}

	if strings.HasPrefix(lower, "show ") {
		what := strings.TrimSpace(strings.ToLower(s[5:]))
		return &parsedShellStmt{kind: stmtShow, raw: s, target: what}, nil
	}

	if strings.HasPrefix(s, "{") && strings.HasSuffix(s, "}") {
		return &parsedShellStmt{kind: stmtRawCommand, raw: s}, nil
	}

	if strings.HasPrefix(s, "rs.") {
		calls, err := parseMethodChain(s[3:])
		if err != nil {
			return nil, err
		}
		return &parsedShellStmt{kind: stmtReplicaSet, raw: s, calls: calls}, nil
	}

	if strings.HasPrefix(s, "sh.") {
		calls, err := parseMethodChain(s[3:])
		if err != nil {
			return nil, err
		}
		return &parsedShellStmt{kind: stmtSharding, raw: s, calls: calls}, nil
	}

	if parsedSession, ok, err := tryParseSessionStatement(s); ok {
		if err != nil {
			return nil, err
		}
		return parsedSession, nil
	}

	if s == "db" {
		return &parsedShellStmt{kind: stmtDBMethod, raw: s, calls: []methodCall{{name: "getName"}}}, nil
	}

	if strings.HasPrefix(s, "db[") {
		closeBracket := findMatchingBracket(s, 2)
		if closeBracket < 0 {
			return nil, fmt.Errorf("unclosed bracket in collection reference: %s", s)
		}
		collName := stripSingleOrDoubleQuotes(s[3:closeBracket])
		rest := strings.TrimSpace(s[closeBracket+1:])
		if !strings.HasPrefix(rest, ".") {
			return nil, fmt.Errorf("expected method call after db[%q]", collName)
		}
		calls, err := parseMethodChain(rest[1:])
		if err != nil {
			return nil, err
		}
		return &parsedShellStmt{kind: stmtCollMethod, raw: s, target: collName, calls: calls}, nil
	}

	if strings.HasPrefix(s, "db.getCollection(") {
		openParen := len("db.getCollection")
		closeParen := findMatchingParen(s, openParen)
		if closeParen < 0 {
			return nil, fmt.Errorf("unclosed db.getCollection(...) call")
		}
		collName := stripSingleOrDoubleQuotes(s[openParen+1 : closeParen])
		rest := strings.TrimSpace(s[closeParen+1:])
		if !strings.HasPrefix(rest, ".") {
			return nil, fmt.Errorf("expected method call after db.getCollection(%q)", collName)
		}
		calls, err := parseMethodChain(rest[1:])
		if err != nil {
			return nil, err
		}
		return &parsedShellStmt{kind: stmtCollMethod, raw: s, target: collName, calls: calls}, nil
	}

	if strings.HasPrefix(s, "db.") {
		rest := s[3:]
		// Distinguish db.<method>(...) vs db.<coll>.<method>(...)
		// Find first '(' or '.' outside quotes/brackets
		dotIdx, parenIdx := findFirstDotOrParen(rest)
		if parenIdx >= 0 && (dotIdx < 0 || parenIdx < dotIdx) {
			// db.<method>(...) — or db.<method>(...).chain(...)
			calls, err := parseMethodChain(rest)
			if err != nil {
				return nil, err
			}
			return &parsedShellStmt{kind: stmtDBMethod, raw: s, calls: calls}, nil
		}
		if dotIdx > 0 {
			collName := strings.TrimSpace(rest[:dotIdx])
			calls, err := parseMethodChain(rest[dotIdx+1:])
			if err != nil {
				return nil, err
			}
			return &parsedShellStmt{kind: stmtCollMethod, raw: s, target: collName, calls: calls}, nil
		}
	}

	return nil, fmt.Errorf("unrecognized MongoDB statement: %s", s)
}

func findFirstDotOrParen(s string) (int, int) {
	inSingle := false
	inDouble := false
	for i := 0; i < len(s); i++ {
		ch := s[i]
		if ch == '\'' && !inDouble {
			inSingle = !inSingle
		} else if ch == '"' && !inSingle {
			inDouble = !inDouble
		} else if !inSingle && !inDouble {
			if ch == '.' {
				return i, -1
			}
			if ch == '(' {
				return -1, i
			}
		}
	}
	return -1, -1
}

func findMatchingBracket(s string, openIdx int) int {
	depth := 0
	inSingle := false
	inDouble := false
	escaped := false
	for i := openIdx; i < len(s); i++ {
		ch := s[i]
		if escaped {
			escaped = false
			continue
		}
		if ch == '\\' && (inSingle || inDouble) {
			escaped = true
			continue
		}
		if ch == '\'' && !inDouble {
			inSingle = !inSingle
			continue
		}
		if ch == '"' && !inSingle {
			inDouble = !inDouble
			continue
		}
		if inSingle || inDouble {
			continue
		}
		if ch == '[' {
			depth++
		} else if ch == ']' {
			depth--
			if depth == 0 {
				return i
			}
		}
	}
	return -1
}

func parseMethodChain(chainStr string) ([]methodCall, error) {
	var calls []methodCall
	s := strings.TrimSpace(chainStr)
	i := 0
	n := len(s)

	for i < n {
		// Skip whitespace and leading dot
		for i < n && (s[i] == ' ' || s[i] == '\t' || s[i] == '\r' || s[i] == '\n') {
			i++
		}
		if i >= n {
			break
		}
		if len(calls) > 0 {
			if s[i] != '.' {
				return nil, fmt.Errorf("expected '.' before chained method at: %s", s[i:])
			}
			i++
			for i < n && (s[i] == ' ' || s[i] == '\t' || s[i] == '\r' || s[i] == '\n') {
				i++
			}
		}

		nameStart := i
		for i < n && isIdentPart(s[i]) {
			i++
		}
		name := s[nameStart:i]
		if name == "" {
			return nil, fmt.Errorf("expected method name at: %s", s[nameStart:])
		}
		for i < n && (s[i] == ' ' || s[i] == '\t' || s[i] == '\r' || s[i] == '\n') {
			i++
		}
		if i >= n || s[i] != '(' {
			// Property access without parens (e.g. db.serverStatus)
			calls = append(calls, methodCall{name: name, argsRaw: ""})
			continue
		}
		closeIdx := findMatchingParen(s, i)
		if closeIdx < 0 {
			return nil, fmt.Errorf("unclosed '(' in %s(...)", name)
		}
		argsRaw := strings.TrimSpace(s[i+1 : closeIdx])
		calls = append(calls, methodCall{name: name, argsRaw: argsRaw})
		i = closeIdx + 1
	}

	if len(calls) == 0 {
		return nil, fmt.Errorf("no method call found")
	}
	return calls, nil
}

func tryParseSessionStatement(s string) (*parsedShellStmt, bool, error) {
	// Support: [var|let|const] <ident> = db.getMongo().startSession(...) or db.startSession(...)
	if eqIdx := strings.IndexByte(s, '='); eqIdx > 0 {
		lhs := strings.TrimSpace(s[:eqIdx])
		rhs := strings.TrimSpace(s[eqIdx+1:])
		for _, kw := range []string{"const ", "let ", "var "} {
			if strings.HasPrefix(lhs, kw) {
				lhs = strings.TrimSpace(lhs[len(kw):])
				break
			}
		}
		if lhs != "" && !strings.ContainsAny(lhs, " .({[") {
			rhsLower := strings.ToLower(rhs)
			if strings.HasPrefix(rhsLower, "db.getmongo().startsession") || strings.HasPrefix(rhsLower, "db.startsession") {
				return &parsedShellStmt{
					kind:   stmtSession,
					raw:    s,
					target: lhs,
					calls:  []methodCall{{name: "startSession"}},
				}, true, nil
			}
		}
	}

	// Support: <sessionVar>.startTransaction(...), commitTransaction(), abortTransaction(), endSession()
	dotIdx := strings.IndexByte(s, '.')
	if dotIdx > 0 {
		prefix := strings.TrimSpace(s[:dotIdx])
		if prefix != "db" && prefix != "rs" && prefix != "sh" && !strings.ContainsAny(prefix, " ({[") {
			calls, err := parseMethodChain(s[dotIdx+1:])
			if err == nil && len(calls) > 0 {
				switch strings.ToLower(calls[0].name) {
				case "starttransaction", "committransaction", "aborttransaction", "endsession":
					return &parsedShellStmt{
						kind:   stmtSession,
						raw:    s,
						target: prefix,
						calls:  calls,
					}, true, nil
				}
			}
		}
	}

	return nil, false, nil
}
