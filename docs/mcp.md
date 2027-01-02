[← README](../README.md)

# MCP server

PrintSilo can expose a [Model Context Protocol](https://modelcontextprotocol.io) (MCP) endpoint so a local AI agent (Cursor, Claude Desktop, VS Code Copilot, and similar) can search the library, manage tags and filaments, find duplicates, scan folders, update metadata, record print history, and write thumbnails from outside the app.

This is an **experimental** feature. By enabling or using it, you assume the risk: the API may change or break, and any client that can reach the endpoint can read and change library data.

The transport is **Streamable HTTP** at `/mcp`.

## Desktop

1. Open **Settings → MCP server**
2. Enable **MCP Server** and Save — PrintSilo starts a localhost listener while the app is running (default port `5000`)
3. Optional: **Settings → HTTPS / SSL** so the MCP listener uses `https://` (use `https://127.0.0.1:5000/mcp` in the client config)
4. Copy the client config from the dialog into your MCP client

```json
{
  "mcpServers": {
    "printventory": {
      "url": "http://127.0.0.1:5000/mcp"
    }
  }
}
```

Disable MCP Server (or quit PrintSilo) to stop the listener.

## Docker / Server mode

The MCP endpoint is always available while the server is running — there is no toggle. Open **Settings → MCP server** for the URL and client config.

```
http://<your-host>:5000/mcp
```

## Tools

Agents can call the library, tag, filament, print-history, thumbnail, DeDup, scan, metadata, slicer, and backup tools listed in **Settings → MCP server**. Destructive actions (`remove_model`, `trash_file`, `move_files`) require `confirm: true`.

To generate thumbnails outside PrintSilo: list models with `get_models_missing_thumbnails`, open each `filePath` on disk, render an image, then call `set_thumbnail` with a PNG or JPEG data URL or raw base64. Pass `excludeIds` for models that cannot be rendered, and `offset` to page, so a batch of permanent failures does not stay at the front of the list. `node thumbnail-worker.js` does this with [stl-thumb](https://github.com/unlimitedbacon/stl-thumb), flattening 3MF files to STL first.
