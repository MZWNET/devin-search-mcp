# @mzwing/devin-search-mcp

Semantic codebase search and web search powered by Devin SWE-grep, `GetMQuery` / `GetEmbeddings` reranking, [Clerc](https://clerc.so1ve.dev) v2, and [clerc-plugin-mcp](https://github.com/mzwing/clerc-plugin-mcp).

Exposes two read-only MCP tools:

- **`devin_code_search`**: multi-turn cloud SWE-grep planning over a local read-only sandbox (system `rg` when available, `.gitignore` and secret filtering, hotspot repo map) followed by line-range verification and cloud `GetMQuery` / `GetEmbeddings` semantic reranking.
- **`devin_web_search`**: Devin cloud web search.

## Install

Requires Node.js >= 24.

```bash
pnpm add -g @mzwing/devin-search-mcp
```

## Authentication

Credentials are resolved automatically in order:

1. `DEVIN_API_KEY` (or `WINDSURF_API_KEY`)
2. `DEVIN_TOKEN_FILE` (or `WINDSURF_CREDENTIALS_DB`), supporting plain token files, `.toml`, `.json`, or `.vscdb`
3. Local PKCE login (`devin-search-mcp login`, stored in `$XDG_CONFIG_HOME/devin-search-mcp/credentials.json`, `0600`)
4. Devin CLI credentials (`~/.local/share/devin/credentials.toml`, macOS and Linux)
5. Devin / Windsurf desktop `state.vscdb` (read-only via `node:sqlite`)

Check active credentials and ripgrep availability:

```bash
devin-search-mcp status
```

## Usage

### CLI

```bash
devin-search-mcp code "where authentication tokens are resolved" -p /path/to/repo
devin-search-mcp web "clerc v2 command schema"
```

### MCP Server

Print a client configuration snippet:

```bash
devin-search-mcp mcp --print-config
```

Start over stdio (or `--http --port 3000`):

```bash
devin-search-mcp mcp
```

Use `--exclude devin_web_search` if your host already provides built-in web search.

## Privacy Note

File reads and `rg` searches run locally and read-only, with `.gitignore`d and secret paths excluded. Selected tree structure and matched code snippets are sent to Devin endpoints for planning and semantic reranking.

## Credits

- [mimimaster/dsh-devin-search](https://github.com/mimimaster/dsh-devin-search)
- [leafmoes/pi-devin-search](https://github.com/leafmoes/pi-devin-search)
- [Killea/devin-search-mcp](https://github.com/Killea/devin-search-mcp)
- [SammySnake-d/fast-context-mcp](https://github.com/SammySnake-d/fast-context-mcp)
- [ferstar/fast-context](https://github.com/ferstar/fast-context)

## License

[MIT](LICENSE)
