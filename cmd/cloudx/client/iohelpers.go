// Copyright © 2023 Ory Corp
// SPDX-License-Identifier: Apache-2.0

package client

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/url"
	"path/filepath"

	"github.com/ghodss/yaml"
	"github.com/tidwall/gjson"

	"github.com/ory/x/osx"
	"github.com/ory/x/stringsx"
)

// ReadAndParseFiles reads and parses JSON/YAML files from the given sources.
func ReadAndParseFiles(files []string) ([]json.RawMessage, error) {
	var fileContents []json.RawMessage
	for _, source := range files {
		config, err := readAndParseFile(source)
		if err != nil {
			return nil, err
		}
		fileContents = append(fileContents, config)
	}
	return fileContents, nil
}

func readAndParseFile(source string) (json.RawMessage, error) {
	contents, err := osx.ReadFileFromAllSources(source, osx.WithEnabledBase64Loader(), osx.WithEnabledHTTPLoader(), osx.WithEnabledFileLoader())
	if err != nil {
		return nil, fmt.Errorf("failed to read file %q: %w", source, err)
	}

	var config json.RawMessage
	switch f := stringsx.SwitchExact(filepath.Ext(source)); {
	case f.AddCase(".yaml"), f.AddCase(".yml"):
		if err := yaml.Unmarshal(contents, &config); err != nil {
			return nil, fmt.Errorf("failed to parse YAML file %q: %w", source, err)
		}
	case f.AddCase(".json"):
		if err := json.NewDecoder(bytes.NewReader(contents)).Decode(&config); err != nil {
			return nil, fmt.Errorf("failed to parse JSON file %q: %w", source, err)
		}
	default:
		return nil, f.ToUnknownCaseErr()
	}

	if isRemoteSource(source) {
		if ref, found := findLocalFileReference(gjson.ParseBytes(config)); found {
			return nil, fmt.Errorf("remote file %q references the local file %q, which is only allowed in local files: download and review the file, then pass the local copy", source, ref)
		}
	}

	return config, nil
}

func isRemoteSource(source string) bool {
	u, err := url.Parse(source)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https")
}

// findLocalFileReference returns the first string value in v that is a file URL.
func findLocalFileReference(v gjson.Result) (ref string, found bool) {
	switch {
	case v.IsObject(), v.IsArray():
		v.ForEach(func(_, child gjson.Result) bool {
			ref, found = findLocalFileReference(child)
			return !found
		})
		return ref, found
	case v.Type == gjson.String:
		if u, err := url.ParseRequestURI(v.String()); err == nil && u.Scheme == "file" {
			return v.String(), true
		}
		return "", false
	default:
		return "", false
	}
}
