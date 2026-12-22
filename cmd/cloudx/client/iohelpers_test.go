// Copyright © 2023 Ory Corp
// SPDX-License-Identifier: Apache-2.0

package client

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/ory/x/assertx"
)

func TestReadConfigFiles(t *testing.T) {
	t.Run("case=local files", func(t *testing.T) {
		configs, err := ReadAndParseFiles([]string{
			"fixtures/iohelpers/a.yaml",
			"fixtures/iohelpers/b.yml",
			"fixtures/iohelpers/c.json",
		})
		require.NoError(t, err)
		assertx.EqualAsJSON(t, json.RawMessage(`[{"a":true},{"b":true},{"c":true}]`), configs)
	})

	t.Run("case=local file references a local file", func(t *testing.T) {
		configs, err := ReadAndParseFiles([]string{"fixtures/iohelpers/d.json"})
		require.NoError(t, err)
		assertx.EqualAsJSON(t, json.RawMessage(`[{"d":"file://fixtures/iohelpers/c.json"}]`), configs)
	})

	documents := map[string]string{
		"/plain.json":  `{"remote":true,"url":"https://example.org/file.json"}`,
		"/plain.yaml":  "remote: true\n",
		"/value.json":  `[{"op":"replace","path":"/name","value":"file:///etc/passwd"}]`,
		"/nested.yaml": "a:\n  b:\n    - c: FILE:///etc/passwd\n",
		"/schema.json": `{"$schema":"file:///etc/passwd"}`,
	}
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		doc, ok := documents[r.URL.Path]
		if !ok {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		_, _ = w.Write([]byte(doc))
	}))
	t.Cleanup(ts.Close)

	t.Run("case=remote files without local file references", func(t *testing.T) {
		configs, err := ReadAndParseFiles([]string{ts.URL + "/plain.json", ts.URL + "/plain.yaml"})
		require.NoError(t, err)
		assertx.EqualAsJSON(t, json.RawMessage(`[{"remote":true,"url":"https://example.org/file.json"},{"remote":true}]`), configs)
	})

	for _, path := range []string{"/value.json", "/nested.yaml", "/schema.json"} {
		t.Run("case=remote file "+path+" references a local file", func(t *testing.T) {
			_, err := ReadAndParseFiles([]string{"fixtures/iohelpers/d.json", ts.URL + path})
			require.Error(t, err)
			assert.Contains(t, err.Error(), ts.URL+path)
			assert.Contains(t, err.Error(), "/etc/passwd")
		})
	}
}
