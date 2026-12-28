// Local-only bridge. stdin and stdout are private pipes to the Astro process.
package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"time"

	drive "github.com/rclone/rclone/backend/iclouddrive"
	"github.com/rclone/rclone/backend/iclouddrive/api"
	"github.com/rclone/rclone/fs/config"
	"github.com/rclone/rclone/fs/config/configfile"
	"github.com/rclone/rclone/fs/fshttp"
	"github.com/rclone/rclone/lib/rest"
)

type resource struct {
	Size                      int64
	DownloadURL, FileChecksum string
}
type field[T any] struct {
	Value T
	Type  string
}
type record struct {
	RecordName, RecordType string
	Fields                 struct {
		Original    field[resource] `json:"resOriginalRes"`
		Thumb       field[resource] `json:"resJPEGThumbRes"`
		MasterRef   field[struct{ RecordName string }]
		FilenameEnc field[string]
		AssetDate   field[int64]
		ItemCount   field[int]
		Duration    field[int64]
		Medium      field[resource] `json:"resVidMedRes"`
		Small       field[resource] `json:"resVidSmallRes"`
	}
}
type command struct {
	Action                           string
	Rank, Limit                      int
	IDs                              []string
	Source, Destination, ContentType string
	Convert                          bool
	Size                             int64
}
type photo struct {
	ID            string  `json:"id"`
	Name          string  `json:"name"`
	Date          int64   `json:"date"`
	Size          int64   `json:"size"`
	Thumb         string  `json:"thumb,omitempty"`
	ThumbSize     int64   `json:"thumbSize,omitempty"`
	ThumbChecksum string  `json:"thumbChecksum,omitempty"`
	Original      string  `json:"original,omitempty"`
	Duration      float64 `json:"duration,omitempty"`
	Video         string  `json:"video,omitempty"`
}

var out = json.NewEncoder(os.Stdout)

func fail(code string) {
	out.Encode(map[string]string{"error": code})
	os.Exit(1)
}

func main() {
	var cmd command
	if json.NewDecoder(os.Stdin).Decode(&cmd) != nil {
		fail("request")
	}
	if cmd.Action == "transfer" {
		transfer(cmd)
		return
	}
	configfile.Install()
	get := func(key string) string {
		value, _ := config.FileGetValue("icloud", key)
		return value
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	// rclone owns the persisted session and interactive reconnect. Never request the password.
	client, err := api.New(
		get("apple_id"), "", get("trust_token"), get("client_id"),
		drive.ReadCookies(get("cookies")), nil, "icloud", api.WsPhotos,
	)
	if err != nil || client.Session.Cookies == nil || client.Authenticate(ctx) != nil || client.Session.Requires2FA() {
		fail("auth")
	}
	endpoint := client.Session.AccountInfo.Webservices[api.WsPhotos].URL + "/database/1/com.apple.photos.cloud/production/private/records/"
	request := func(method string, body map[string]any) []record {
		body["zoneID"] = map[string]string{"zoneName": "PrimarySync"}
		var result struct {
			Records         []record
			ServerErrorCode string
		}
		res, err := client.Session.Request(ctx, rest.Opts{
			Method:       "POST",
			RootURL:      endpoint + method + "?remapEnums=true",
			ExtraHeaders: client.Session.GetHeaders(map[string]string{"Content-Type": "text/plain"}),
		}, body, &result)
		if res != nil && (res.StatusCode == 401 || res.StatusCode == 421 || res.StatusCode == 423) {
			fail("auth")
		}
		if err != nil || result.ServerErrorCode != "" || result.Records == nil {
			fail("query")
		}
		return result.Records
	}
	if cmd.Action == "count" {
		records := request("query", map[string]any{
			"zoneWide": true, "resultsLimit": 1,
			"query": map[string]any{
				"recordType": "HyperionIndexCountLookup",
				"filterBy": map[string]any{
					"fieldName": "indexCountID", "comparator": "IN",
					"fieldValue": map[string]any{"type": "STRING_LIST", "value": []string{"CPLAssetByAssetDateWithoutHiddenOrDeleted"}},
				},
			},
		})
		if len(records) != 1 {
			fail("query")
		}
		out.Encode(map[string]int{"count": records[0].Fields.ItemCount.Value})
		return
	}
	keys := []string{"masterRef", "assetDate", "duration", "filenameEnc", "resOriginalRes", "resJPEGThumbRes"}
	body := map[string]any{"desiredKeys": keys}
	var records []record
	if cmd.Action == "lookup" {
		body["desiredKeys"] = append(keys, "resVidMedRes", "resVidSmallRes")
		if len(cmd.IDs) == 0 || len(cmd.IDs) > 100 {
			fail("request")
		}
		refs := []map[string]string{}
		for _, id := range cmd.IDs {
			refs = append(refs, map[string]string{"recordName": id})
		}
		body["records"] = refs
		records = request("lookup", body)
	} else {
		if cmd.Limit < 1 || cmd.Limit > 100 || cmd.Rank < 0 {
			fail("request")
		}
		filter := func(name, kind string, value any) any {
			return map[string]any{"fieldName": name, "fieldValue": map[string]any{"type": kind, "value": value}, "comparator": "EQUALS"}
		}
		// Apple ranks assets, but limits responses by the total number of
		// records. Several assets can reference the same master.
		body["query"] = map[string]any{
			"recordType": "CPLAssetAndMasterByAssetDateWithoutHiddenOrDeleted",
			"filterBy": []any{
				filter("startRank", "INT64", cmd.Rank),
				filter("direction", "STRING", "ASCENDING"),
			},
		}
		body["resultsLimit"] = cmd.Limit * 2
		records = request("query", body)
	}
	assets := map[string]record{}
	masters := map[string]record{}
	var order []string
	for _, r := range records {
		if r.RecordType == "CPLMaster" {
			masters[r.RecordName] = r
			if cmd.Action == "lookup" {
				order = append(order, r.RecordName)
			}
		}
	}
	if cmd.Action == "page" {
		remaining := cmd.Limit
		for _, r := range records {
			if r.RecordType != "CPLAsset" {
				continue
			}
			if remaining == 0 {
				break
			}
			remaining--
			id := r.Fields.MasterRef.Value.RecordName
			if _, exists := assets[id]; exists {
				continue
			}
			assets[id] = r
			order = append(order, id)
		}
	}
	photos := []photo{}
	for _, id := range order {
		r, ok := masters[id]
		if !ok {
			continue
		}
		f := r.Fields
		name := f.FilenameEnc.Value
		if f.FilenameEnc.Type != "STRING" {
			data, _ := base64.StdEncoding.DecodeString(name)
			name = string(data)
		}
		o, t := f.Original.Value, f.Thumb.Value
		asset := assets[r.RecordName].Fields
		p := photo{ID: r.RecordName, Name: name, Date: asset.AssetDate.Value, Size: o.Size, Duration: float64(asset.Duration.Value) / 1000}
		for _, video := range []resource{f.Medium.Value, f.Small.Value} {
			if appleURL(video.DownloadURL) && video.DownloadURL != o.DownloadURL {
				p.Video = video.DownloadURL
				break
			}
		}
		if cmd.Action == "lookup" && appleURL(o.DownloadURL) {
			p.Original = o.DownloadURL
		}
		thumbPath, _, _ := strings.Cut(t.DownloadURL, "?")
		originalPath, _, _ := strings.Cut(o.DownloadURL, "?")
		if t.Size > 0 && t.Size <= 1<<20 && appleURL(t.DownloadURL) &&
			t.FileChecksum != "" && t.FileChecksum != o.FileChecksum && thumbPath != originalPath {
			p.Thumb = t.DownloadURL
			p.ThumbSize = t.Size
			p.ThumbChecksum = t.FileChecksum
		}
		photos = append(photos, p)
	}
	out.Encode(map[string]any{"rank": cmd.Rank, "photos": photos})
}

func appleURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil {
		return false
	}
	for _, suffix := range []string{".icloud.com", ".icloud-content.com", ".apple.com"} {
		if strings.HasSuffix(u.Hostname(), suffix) {
			return true
		}
	}
	return false
}

type progress struct {
	sent int64
	last time.Time
}

func (p *progress) Write(b []byte) (int, error) {
	p.sent += int64(len(b))
	if time.Since(p.last) > 150*time.Millisecond {
		out.Encode(map[string]int64{"bytes": p.sent})
		p.last = time.Now()
	}
	return len(b), nil
}

func transfer(cmd command) {
	if !appleURL(cmd.Source) || cmd.Size <= 0 {
		fail("source")
	}
	client := fshttp.NewClient(context.Background())
	client.Timeout = 30 * time.Minute
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	response, err := client.Get(cmd.Source)
	if err != nil || response.StatusCode != 200 {
		fail("download")
	}
	defer response.Body.Close()
	if response.ContentLength >= 0 && response.ContentLength != cmd.Size {
		fail("size")
	}
	// The PUT pulls from the GET body. No producer queue, temp file, or automatic retry.
	meter := &progress{}
	var source io.Reader = io.TeeReader(io.LimitReader(response.Body, cmd.Size), meter)
	length := cmd.Size
	if cmd.Convert {
		convert := exec.Command("magick", "-limit", "thread", "1", "heic:-[0]", "-auto-orient", "-colorspace", "sRGB", "-resize", "2560x2560>", "-strip", "-quality", "88", "jpeg:-")
		convert.Env = append(os.Environ(), "MAGICK_TEMPORARY_PATH=/dev/shm")
		convert.Stdin = source
		jpeg, err := convert.Output()
		if err != nil || meter.sent != cmd.Size || len(jpeg) == 0 {
			fail("convert")
		}
		source = bytes.NewReader(jpeg)
		length = int64(len(jpeg))
	}
	req, err := http.NewRequest("PUT", cmd.Destination, source)
	if err != nil {
		fail("destination")
	}
	req.ContentLength = length
	req.Header.Set("Content-Type", cmd.ContentType)
	result, err := client.Do(req)
	if err != nil || result.StatusCode/100 != 2 || meter.sent != cmd.Size {
		fail("upload")
	}
	result.Body.Close()
	out.Encode(map[string]int64{"bytes": meter.sent})
}
