package driver

import "strings"

// CanMongoRegexFollowByte reports whether a '/' immediately following ch (with optional whitespace)
// begins a JavaScript/MQL regex literal rather than a division operator.
func CanMongoRegexFollowByte(ch byte) bool {
	switch ch {
	case '(', ',', ':', '[', '{', '=', '!', '&', '|', '?', ';', '+', '-', '*', '%', '<', '>', '^', '~':
		return true
	default:
		return false
	}
}

// ReadMongoRegexLiteral parses a JS/MQL regex literal starting at input[start] == '/'.
// It handles escaped characters and character classes ([...]) so '/' inside [...] does not terminate early.
func ReadMongoRegexLiteral(input string, start int) (pattern string, flags string, nextIdx int, ok bool) {
	if start < 0 || start >= len(input) || input[start] != '/' {
		return "", "", start, false
	}
	i := start + 1
	n := len(input)
	var pat strings.Builder
	closed := false
	inClass := false
	for i < n {
		ch := input[i]
		if ch == '\\' && i+1 < n {
			pat.WriteByte(ch)
			pat.WriteByte(input[i+1])
			i += 2
			continue
		}
		if ch == '[' && !inClass {
			inClass = true
		} else if ch == ']' && inClass {
			inClass = false
		} else if ch == '/' && !inClass {
			closed = true
			i++
			break
		}
		if ch == '\n' || ch == '\r' {
			return "", "", start, false
		}
		pat.WriteByte(ch)
		i++
	}
	if !closed {
		return "", "", start, false
	}
	var fl strings.Builder
	for i < n && ((input[i] >= 'a' && input[i] <= 'z') || (input[i] >= 'A' && input[i] <= 'Z')) {
		fl.WriteByte(input[i])
		i++
	}
	return pat.String(), fl.String(), i, true
}

func isMongoLineStartWhitespace(s string, idx int) bool {
	for j := idx - 1; j >= 0; j-- {
		ch := s[j]
		if ch == '\n' {
			return true
		}
		if ch != ' ' && ch != '\t' && ch != '\r' {
			return false
		}
	}
	return true
}

func nextMongoNonSpaceStartsWithDot(s string, idx int) bool {
	n := len(s)
	for idx < n {
		c := s[idx]
		if c == ' ' || c == '\t' || c == '\r' || c == '\n' {
			idx++
			continue
		}
		// Skip // line comments
		if c == '/' && idx+1 < n && s[idx+1] == '/' {
			for idx < n && s[idx] != '\n' {
				idx++
			}
			continue
		}
		// Skip /* */ block comments
		if c == '/' && idx+1 < n && s[idx+1] == '*' {
			idx += 2
			for idx+1 < n && !(s[idx] == '*' && s[idx+1] == '/') {
				idx++
			}
			if idx+1 < n {
				idx += 2
			} else {
				idx = n
			}
			continue
		}
		return c == '.'
	}
	return false
}

// SplitMongoStatements splits a MongoDB shell script into individual statements,
// respecting JS/MQL strings (' " `), regex literals (/.../), comments (//, --, /* */),
// (), {}, [] nesting, and multi-line method chaining.
func SplitMongoStatements(raw string) []string {
	var stmts []string
	var cur strings.Builder
	n := len(raw)
	i := 0
	depthParen := 0
	depthBrace := 0
	depthBracket := 0
	inSingle := false
	inDouble := false
	inBacktick := false
	escaped := false
	canStartRegex := true

	flush := func() {
		s := strings.TrimSpace(cur.String())
		cur.Reset()
		if s != "" && strings.TrimSpace(StripLeadingComments(s)) != "" {
			stmts = append(stmts, s)
		}
		canStartRegex = true
	}

	for i < n {
		ch := raw[i]
		if escaped {
			cur.WriteByte(ch)
			escaped = false
			i++
			continue
		}
		if (inSingle || inDouble || inBacktick) && ch == '\\' {
			cur.WriteByte(ch)
			escaped = true
			i++
			continue
		}
		if ch == '\'' && !inDouble && !inBacktick {
			inSingle = !inSingle
			canStartRegex = false
			cur.WriteByte(ch)
			i++
			continue
		}
		if ch == '"' && !inSingle && !inBacktick {
			inDouble = !inDouble
			canStartRegex = false
			cur.WriteByte(ch)
			i++
			continue
		}
		if ch == '`' && !inSingle && !inDouble {
			inBacktick = !inBacktick
			canStartRegex = false
			cur.WriteByte(ch)
			i++
			continue
		}
		if inSingle || inDouble || inBacktick {
			cur.WriteByte(ch)
			i++
			continue
		}

		// Line comment: // ...
		if ch == '/' && i+1 < n && raw[i+1] == '/' {
			for i < n && raw[i] != '\n' {
				i++
			}
			continue
		}
		// Legacy SQL-style line comment: -- at line start followed by whitespace/EOL
		if ch == '-' && i+1 < n && raw[i+1] == '-' && isMongoLineStartWhitespace(raw, i) &&
			(i+2 == n || raw[i+2] == ' ' || raw[i+2] == '\t' || raw[i+2] == '\r' || raw[i+2] == '\n') {
			for i < n && raw[i] != '\n' {
				i++
			}
			continue
		}
		// Block comment: /* ... */
		if ch == '/' && i+1 < n && raw[i+1] == '*' {
			i += 2
			for i+1 < n && !(raw[i] == '*' && raw[i+1] == '/') {
				i++
			}
			if i+1 < n {
				i += 2
			} else {
				i = n
			}
			continue
		}
		// Regex literal: /pattern/flags
		if ch == '/' && canStartRegex {
			if _, _, nextIdx, ok := ReadMongoRegexLiteral(raw, i); ok {
				cur.WriteString(raw[i:nextIdx])
				i = nextIdx
				canStartRegex = false
				continue
			}
		}

		switch ch {
		case '(':
			depthParen++
			canStartRegex = true
			cur.WriteByte(ch)
		case ')':
			if depthParen > 0 {
				depthParen--
			}
			canStartRegex = false
			cur.WriteByte(ch)
		case '{':
			depthBrace++
			canStartRegex = true
			cur.WriteByte(ch)
		case '}':
			if depthBrace > 0 {
				depthBrace--
			}
			canStartRegex = false
			cur.WriteByte(ch)
		case '[':
			depthBracket++
			canStartRegex = true
			cur.WriteByte(ch)
		case ']':
			if depthBracket > 0 {
				depthBracket--
			}
			canStartRegex = false
			cur.WriteByte(ch)
		case ';':
			if depthParen == 0 && depthBrace == 0 && depthBracket == 0 {
				flush()
			} else {
				cur.WriteByte(ch)
				canStartRegex = true
			}
		case '\n':
			if depthParen == 0 && depthBrace == 0 && depthBracket == 0 {
				trimmed := strings.TrimSpace(cur.String())
				lower := strings.ToLower(trimmed)
				if strings.HasPrefix(lower, "use ") || strings.HasPrefix(lower, "show ") {
					flush()
				} else if trimmed != "" && !strings.HasSuffix(trimmed, ".") && !nextMongoNonSpaceStartsWithDot(raw, i+1) {
					flush()
				} else {
					cur.WriteByte(ch)
				}
			} else {
				cur.WriteByte(ch)
			}
		default:
			cur.WriteByte(ch)
			if ch != ' ' && ch != '\t' && ch != '\r' {
				canStartRegex = CanMongoRegexFollowByte(ch)
			}
		}
		i++
	}
	flush()
	return stmts
}

// SanitizeMongoJS blanks out string literals, regex literals, and comments so
// read-only inspection only sees executable MQL identifiers and operators.
func SanitizeMongoJS(raw string) string {
	var out strings.Builder
	n := len(raw)
	i := 0
	inSingle := false
	inDouble := false
	inBacktick := false
	escaped := false
	canStartRegex := true

	for i < n {
		ch := raw[i]
		if escaped {
			out.WriteByte(' ')
			escaped = false
			i++
			continue
		}
		if (inSingle || inDouble || inBacktick) && ch == '\\' {
			out.WriteByte(' ')
			escaped = true
			i++
			continue
		}
		if ch == '\'' && !inDouble && !inBacktick {
			inSingle = !inSingle
			canStartRegex = false
			out.WriteByte(' ')
			i++
			continue
		}
		if ch == '"' && !inSingle && !inBacktick {
			inDouble = !inDouble
			canStartRegex = false
			out.WriteByte(' ')
			i++
			continue
		}
		if ch == '`' && !inSingle && !inDouble {
			inBacktick = !inBacktick
			canStartRegex = false
			out.WriteByte(' ')
			i++
			continue
		}
		if inSingle || inDouble || inBacktick {
			out.WriteByte(' ')
			i++
			continue
		}
		if ch == '/' && i+1 < n && raw[i+1] == '/' {
			for i < n && raw[i] != '\n' {
				out.WriteByte(' ')
				i++
			}
			continue
		}
		if ch == '-' && i+1 < n && raw[i+1] == '-' && isMongoLineStartWhitespace(raw, i) &&
			(i+2 == n || raw[i+2] == ' ' || raw[i+2] == '\t' || raw[i+2] == '\r' || raw[i+2] == '\n') {
			for i < n && raw[i] != '\n' {
				out.WriteByte(' ')
				i++
			}
			continue
		}
		if ch == '/' && i+1 < n && raw[i+1] == '*' {
			out.WriteString("  ")
			i += 2
			for i+1 < n && !(raw[i] == '*' && raw[i+1] == '/') {
				out.WriteByte(' ')
				i++
			}
			if i+1 < n {
				out.WriteString("  ")
				i += 2
			} else {
				i = n
			}
			continue
		}
		if ch == '/' && canStartRegex {
			if _, _, nextIdx, ok := ReadMongoRegexLiteral(raw, i); ok {
				for k := i; k < nextIdx; k++ {
					out.WriteByte(' ')
				}
				i = nextIdx
				canStartRegex = false
				continue
			}
		}
		out.WriteByte(ch)
		if ch != ' ' && ch != '\t' && ch != '\r' && ch != '\n' {
			canStartRegex = CanMongoRegexFollowByte(ch)
		}
		i++
	}
	return out.String()
}

// FindMatchingMongoParen returns the index of the ')' matching s[openIdx] == '(',
// respecting strings (' " `), comments (//, /* */), and regex literals (/.../).
func FindMatchingMongoParen(s string, openIdx int) int {
	depth := 0
	inSingle := false
	inDouble := false
	inBacktick := false
	escaped := false
	canStartRegex := true
	for i := openIdx; i < len(s); i++ {
		ch := s[i]
		if escaped {
			escaped = false
			continue
		}
		if ch == '\\' && (inSingle || inDouble || inBacktick) {
			escaped = true
			continue
		}
		if ch == '\'' && !inDouble && !inBacktick {
			inSingle = !inSingle
			canStartRegex = false
			continue
		}
		if ch == '"' && !inSingle && !inBacktick {
			inDouble = !inDouble
			canStartRegex = false
			continue
		}
		if ch == '`' && !inSingle && !inDouble {
			inBacktick = !inBacktick
			canStartRegex = false
			continue
		}
		if inSingle || inDouble || inBacktick {
			continue
		}
		if ch == '/' && i+1 < len(s) && s[i+1] == '/' {
			i += 2
			for i < len(s) && s[i] != '\n' {
				i++
			}
			continue
		}
		if ch == '/' && i+1 < len(s) && s[i+1] == '*' {
			i += 2
			for i+1 < len(s) && !(s[i] == '*' && s[i+1] == '/') {
				i++
			}
			if i+1 < len(s) {
				i++
			}
			continue
		}
		if ch == '/' && canStartRegex {
			if _, _, nextIdx, ok := ReadMongoRegexLiteral(s, i); ok {
				i = nextIdx - 1
				canStartRegex = false
				continue
			}
		}
		if ch == '(' {
			depth++
			canStartRegex = true
			continue
		}
		if ch == ')' {
			depth--
			if depth == 0 {
				return i
			}
			canStartRegex = false
			continue
		}
		if ch != ' ' && ch != '\t' && ch != '\r' && ch != '\n' {
			canStartRegex = CanMongoRegexFollowByte(ch)
		}
	}
	return -1
}

// SplitMongoTopLevelArgs splits comma-separated MQL call arguments at depth 0,
// respecting strings (' " `), comments (//, /* */), regex literals (/.../), and (), {}, [] nesting.
func SplitMongoTopLevelArgs(raw string) []string {
	var args []string
	var cur strings.Builder
	depthParen := 0
	depthBrace := 0
	depthBracket := 0
	inSingle := false
	inDouble := false
	inBacktick := false
	escaped := false
	canStartRegex := true

	for i := 0; i < len(raw); i++ {
		ch := raw[i]
		if escaped {
			cur.WriteByte(ch)
			escaped = false
			continue
		}
		if ch == '\\' && (inSingle || inDouble || inBacktick) {
			cur.WriteByte(ch)
			escaped = true
			continue
		}
		if ch == '\'' && !inDouble && !inBacktick {
			inSingle = !inSingle
			canStartRegex = false
			cur.WriteByte(ch)
			continue
		}
		if ch == '"' && !inSingle && !inBacktick {
			inDouble = !inDouble
			canStartRegex = false
			cur.WriteByte(ch)
			continue
		}
		if ch == '`' && !inSingle && !inDouble {
			inBacktick = !inBacktick
			canStartRegex = false
			cur.WriteByte(ch)
			continue
		}
		if !inSingle && !inDouble && !inBacktick {
			if ch == '/' && i+1 < len(raw) && raw[i+1] == '/' {
				start := i
				i += 2
				for i < len(raw) && raw[i] != '\n' {
					i++
				}
				if i < len(raw) {
					cur.WriteString(raw[start : i+1])
				} else {
					cur.WriteString(raw[start:])
				}
				continue
			}
			if ch == '/' && i+1 < len(raw) && raw[i+1] == '*' {
				start := i
				i += 2
				for i+1 < len(raw) && !(raw[i] == '*' && raw[i+1] == '/') {
					i++
				}
				if i+1 < len(raw) {
					i++
					cur.WriteString(raw[start : i+1])
				} else {
					cur.WriteString(raw[start:])
				}
				continue
			}
			if ch == '/' && canStartRegex {
				if _, _, nextIdx, ok := ReadMongoRegexLiteral(raw, i); ok {
					cur.WriteString(raw[i:nextIdx])
					i = nextIdx - 1
					canStartRegex = false
					continue
				}
			}
			switch ch {
			case '(':
				depthParen++
			case ')':
				depthParen--
			case '{':
				depthBrace++
			case '}':
				depthBrace--
			case '[':
				depthBracket++
			case ']':
				depthBracket--
			case ',':
				if depthParen == 0 && depthBrace == 0 && depthBracket == 0 {
					args = append(args, strings.TrimSpace(cur.String()))
					cur.Reset()
					canStartRegex = true
					continue
				}
			}
			if ch != ' ' && ch != '\t' && ch != '\r' && ch != '\n' {
				canStartRegex = CanMongoRegexFollowByte(ch)
			}
		}
		cur.WriteByte(ch)
	}
	if strings.TrimSpace(cur.String()) != "" {
		args = append(args, strings.TrimSpace(cur.String()))
	}
	return args
}
