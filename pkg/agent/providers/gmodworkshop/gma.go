package gmodworkshop

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/volume"
)

const (
	gmaMagic           = "GMAD"
	maxGMADEntries     = 8192
	maxGMADTotalBytes  = 512 << 20
	maxGMADStringBytes = 64 << 10
)

type gmaFileEntry struct {
	relPath string
	size    int64
}

func isGMADFile(path string) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer func() { _ = f.Close() }()
	var hdr [4]byte
	_, err = io.ReadFull(f, hdr[:])
	return err == nil && string(hdr[:]) == gmaMagic
}

func extractGMAFileInRoot(srcFile string, root *os.Root, addonDir string, _ bool) error {
	f, err := os.Open(srcFile)
	if err != nil {
		return err
	}
	defer func() { _ = f.Close() }()
	br := bufio.NewReaderSize(f, 64*1024)
	entries, err := readGMADHeaderAndEntries(br)
	if err != nil {
		return err
	}
	return extractGMADPayloads(br, root, addonDir, entries)
}

func readGMADHeaderAndEntries(br *bufio.Reader) ([]gmaFileEntry, error) {
	var prefix [21]byte
	if _, err := io.ReadFull(br, prefix[:]); err != nil {
		return nil, fmt.Errorf("read gmad header: %w", err)
	}
	if string(prefix[:4]) != gmaMagic {
		return nil, errors.New("invalid gmad magic header")
	}
	version := prefix[4]
	if version == 0 {
		return nil, errors.New("invalid gmad version 0")
	}
	if version > 1 {
		for {
			req, err := readCString(br)
			if err != nil {
				return nil, fmt.Errorf("read gmad required content: %w", err)
			}
			if req == "" {
				break
			}
		}
	}
	for range 3 {
		if _, err := readCString(br); err != nil {
			return nil, fmt.Errorf("read gmad metadata string: %w", err)
		}
	}
	var addonVer uint32
	if err := binary.Read(br, binary.LittleEndian, &addonVer); err != nil {
		return nil, fmt.Errorf("read gmad addon version: %w", err)
	}
	return readGMADFileTable(br)
}

func readGMADFileTable(br *bufio.Reader) ([]gmaFileEntry, error) {
	var entries []gmaFileEntry
	var totalBytes int64
	for {
		var fileNum uint32
		if err := binary.Read(br, binary.LittleEndian, &fileNum); err != nil {
			return nil, fmt.Errorf("read gmad file number: %w", err)
		}
		if fileNum == 0 {
			return entries, nil
		}
		if len(entries) >= maxGMADEntries {
			return nil, fmt.Errorf("gmad entry count exceeds limit %d", maxGMADEntries)
		}
		rawPath, err := readCString(br)
		if err != nil {
			return nil, fmt.Errorf("read gmad entry path: %w", err)
		}
		cleanRel, ok := sanitizeGMARelPath(rawPath)
		if !ok {
			return nil, fmt.Errorf("unsafe gmad entry path %q", rawPath)
		}
		var size int64
		var crc uint32
		if err := binary.Read(br, binary.LittleEndian, &size); err != nil {
			return nil, fmt.Errorf("read gmad entry size: %w", err)
		}
		if err := binary.Read(br, binary.LittleEndian, &crc); err != nil {
			return nil, fmt.Errorf("read gmad entry crc: %w", err)
		}
		if size < 0 || size > maxGMADTotalBytes || totalBytes+size > maxGMADTotalBytes {
			return nil, fmt.Errorf("gmad entry %q size %d exceeds byte limit", cleanRel, size)
		}
		totalBytes += size
		entries = append(entries, gmaFileEntry{relPath: cleanRel, size: size})
	}
}

func extractGMADPayloads(br *bufio.Reader, root *os.Root, addonDir string, entries []gmaFileEntry) error {
	if _, err := volume.EnsureSafeDirInRoot(root, addonDir); err != nil {
		return err
	}
	for _, entry := range entries {
		payload := make([]byte, entry.size)
		if _, err := io.ReadFull(br, payload); err != nil {
			return fmt.Errorf("read gmad payload %q: %w", entry.relPath, err)
		}
		dstRel := addonDir + "/" + entry.relPath
		if err := volume.WriteFileAtomicInRoot(root, dstRel, payload, 0o644); err != nil {
			return fmt.Errorf("write gmad entry %q: %w", dstRel, err)
		}
	}
	return nil
}

func readCString(br *bufio.Reader) (string, error) {
	var buf bytes.Buffer
	for range maxGMADStringBytes {
		b, err := br.ReadByte()
		if err != nil {
			return "", err
		}
		if b == 0 {
			return buf.String(), nil
		}
		buf.WriteByte(b)
	}
	return "", errors.New("gmad string exceeds maximum length")
}

func sanitizeGMARelPath(raw string) (string, bool) {
	if strings.ContainsRune(raw, '\\') || strings.HasPrefix(raw, "/") || containsDotDotSegment(raw) {
		return "", false
	}
	cleaned := driver.CleanWorkspaceRelPath(raw)
	if cleaned == "" || strings.HasPrefix(filepath.Base(cleaned), ".gp-") {
		return "", false
	}
	return cleaned, true
}

func containsDotDotSegment(raw string) bool {
	for _, seg := range strings.Split(raw, "/") {
		if seg == ".." {
			return true
		}
	}
	return false
}
