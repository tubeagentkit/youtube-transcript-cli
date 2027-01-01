# gyt: YouTube transcripts from your terminal

Command line for the [GetYouTubeTranscript](https://getyoutubetranscript.com) API: get a YouTube video's transcript, search YouTube, list a channel's or a playlist's videos. Built on the official [Node.js SDK](https://github.com/tubeagentkit/youtube-transcript-api-node).

![gyt printing a timestamped transcript, YouTube search results and a playlist](assets/preview.png)

```bash
npm install -g @tubeagentkit/cli
gyt login            # paste your API key (get one at https://getyoutubetranscript.com/developers)
gyt transcript https://www.youtube.com/watch?v=dQw4w9WgXcQ
```

Needs Node 18 or newer.

Setup guide with examples: [getyoutubetranscript.com/integrations/cli](https://getyoutubetranscript.com/integrations/cli)

## Commands

| Command | What it does |
| --- | --- |
| `gyt login` | Checks your API key against the API (a free call), then saves it to `~/.config/gyt/config.json` with owner-only permissions. The key is not shown as you type or paste it. Reads it from stdin when piped. |
| `gyt logout` | Deletes the saved key. |
| `gyt transcript <url or id>` | Prints the transcript. `--timestamps` prints one `[m:ss]` line per caption, `--lang es` picks a language, `--json` prints the full response. |
| `gyt search <query>` | Lists matching videos as `id<TAB>title`. `--type channel`, `--limit 5`, `--json`. |
| `gyt channel <@handle, url or id>` | Lists a channel's latest videos. `--limit 20` (default) and up: `gyt` reads as many pages as it needs, about 30 videos each. `--json`. |
| `gyt playlist <url or id>` | Lists the videos in a playlist as `id<TAB>title`. `--limit 20` (default) and up: `gyt` reads as many pages as it needs, up to 100 videos each. `--json` (includes the playlist title and `has_more`). Says so on stderr when a playlist is private, deleted or empty. |
| `gyt credits` | Shows your plan and remaining credits (free call). |

## Use in scripts

The key comes from `GYT_API_KEY` (or `YOUTUBE_TRANSCRIPT_API_KEY`) first, so CI never needs a saved file:

```bash
GYT_API_KEY=sk_live_... gyt transcript dQw4w9WgXcQ --json | jq -r .transcript
```

Output goes to stdout and errors to stderr. Exit codes: `0` success, `1` API or network error, `2` wrong usage (bad option, missing key).

## Save a YouTube playlist as Markdown notes

Writes one `.md` file per video into a `notes` folder: the title as a heading, the link, then the transcript. Put the folder in an Obsidian vault or a docs repo. Runs in bash and zsh.

```bash
mkdir -p notes
gyt playlist "PASTE_PLAYLIST_LINK" --limit 50 | while IFS=$'\t' read -r id title; do
  link="https://www.youtube.com/watch?v=$id"
  name=$(printf '%s' "${title:0:50}" | tr './\\:*?"<>|#^[]' ' ')
  file="notes/$name ($id).md"
  ls -A notes | grep -qF "($id).md" && continue
  text=$(gyt transcript "$link" < /dev/null) || continue
  printf '# %s\n\n%s\n\n%s\n' "$title" "$link" "$text" > "$file"
done
```

It saves the first 50 videos. Raise `--limit` for longer playlists. Videos already saved are skipped when you run it again. In a cron job, set a UTF-8 locale first, for example `export LC_ALL=en_US.UTF-8`, so long titles in other scripts save correctly. Error 402 means the credits have run out.

## Credits

A transcript costs 1 credit, with or without timestamps. A search page, a channel video page or a playlist page costs 1 credit, so `gyt channel @name --limit 90` usually costs 3. Failed requests are not charged. See the [API docs](https://getyoutubetranscript.com/docs) for every endpoint's cost.

## License

MIT.
