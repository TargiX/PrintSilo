<div align="center">

<img src="logo.png" alt="" width="104">

# PrintSilo

**A desktop library for your STL and 3MF files.**<br>
Find a model in seconds, see its real size on your printer's bed,<br>open it in your slicer and keep a record of every print.

[![Release](https://img.shields.io/github/v/release/TargiX/PrintSilo?label=release&color=5b7fd6)](https://github.com/TargiX/PrintSilo/releases/latest)
[![macOS](https://img.shields.io/badge/macOS-Apple%20Silicon%20%2B%20Intel-3a3843?logo=apple&logoColor=white)](#install)
[![Windows and Linux](https://img.shields.io/badge/Windows%20%2B%20Linux-beta-3a3843)](#install)
[![License: MIT](https://img.shields.io/badge/license-MIT-3a3843)](LICENSE.txt)

[**Download**](#install) · [Website](https://printsilo.app) · [Guide](GUIDE.md) · [Changelog](https://printsilo.app/changelog) · [Report a problem](https://github.com/TargiX/PrintSilo/issues)

</div>

<img src="site/tour/library.webp" alt="The PrintSilo library: a wall of model pictures with search and filters on the left">

## What it does

- **Shows every model you have.** Point it at your folders and it draws a picture of each STL and 3MF, inside ZIP archives too. Your files stay where they are.
- **Finds things fast.** Search and filters are one field: names, tags, collections, designers, filaments, print status.
- **Shows the real size.** Models stand on your printer's bed at true scale. Bambu Studio, OrcaSlicer and PrusaSlicer projects keep their plates, positions and painted colors.
- **Opens your slicer.** One button on every model.
- **Cleans up duplicates.** Copies are found by content, so a new name does not hide them. You see what stays and what goes to Trash first.
- **Remembers your prints.** A queue from Want to Printed, and a log with printer, filament, date and result.

<table>
<tr>
<td width="50%"><img src="site/app-plates.webp" alt="A 3MF project with four plates in the 3D preview"></td>
<td width="50%"><img src="site/tour/queue.webp" alt="The print queue: Want, Queued, Printing, Printed, Failed"></td>
</tr>
<tr>
<td align="center">A project on its plates, in its own colors</td>
<td align="center">What is printing and what is next</td>
</tr>
</table>

The [full list](https://printsilo.app/#spec) has everything else: more file types, Spoolman, printers on your network, statistics, AI tagging.

## Install

| | Download | Notes |
| --- | --- | --- |
| **macOS** | [Latest release](https://github.com/TargiX/PrintSilo/releases/latest), `.dmg` | Apple Silicon and Intel. Signed and notarized. |
| **Windows** | [Newest beta](https://github.com/TargiX/PrintSilo/releases), `.exe` | Windows 10 and 11. Not signed yet: in the Windows warning choose **More info > Run anyway**. |
| **Linux** | [Newest beta](https://github.com/TargiX/PrintSilo/releases), `.deb` or `.AppImage` | Ubuntu 22.04, Debian 12 or newer. The AppImage needs FUSE 2 (`libfuse2`). |

Then press **Scan folder** and pick where your models live. From version 3.1.2 PrintSilo updates itself.

<details>
<summary>Where the library is stored</summary>

- **macOS**: `~/Library/Application Support/PrintSilo`
- **Windows**: `%LOCALAPPDATA%\PrintSilo`
- **Linux**: `~/.config/PrintSilo`

Updating or uninstalling leaves this folder in place. If you used Printventory, PrintSilo copies that library on first launch and leaves the original untouched, so you can keep both.

</details>

## Server mode

PrintSilo can also run on a home server and open in a browser on any device in your network.

- [Server mode](docs/server.md): run it with `--server`, HTTPS, scheduled scans
- [Docker](docs/docker.md): compose files, volumes, network shares
- [MCP server](docs/mcp.md): let an AI agent on your computer search and edit the library

## Privacy policy

Your library, settings and model files stay on your computer or server. PrintSilo contacts other systems only for:

- **Updates:** at startup and every six hours it asks GitHub for a newer version and downloads it from there.
- **Usage counts:** a launch, once a day while the app stays open, and the first install. They go to `stats.phosphene.cc`, a server run by the author, with a random ID, the app and system version, the language and the screen size. No file names, paths, tags or printers, and no IP address is stored. On by default; turn them off in **Settings > Share anonymous usage counts**, in the Windows installer, or with `PRINTSILO_NO_ANALYTICS=1`.
- **AI tagging:** only when you use it, the model details go to the AI service chosen in settings (by default [Puter](https://puter.com)).
- **Ask ChatGPT:** only when you use it, the model file is copied to the clipboard and ChatGPT opens. Nothing is sent until you paste it.
- **Services you connect:** printers, Spoolman, slicers and others, only at the addresses you set.

The printsilo.app website counts visits the same way and respects Do Not Track and Global Privacy Control.

## Code signing policy

macOS builds are signed with an Apple Developer ID and notarized by Apple. Windows and Linux builds are not signed yet. [Who builds and approves releases](docs/code-signing.md).

## Contributing

Bug reports with your system, slicer and PrintSilo version help most: [open an issue](https://github.com/TargiX/PrintSilo/issues). To build the app yourself, see [Development](docs/development.md).

## Credits

PrintSilo is a fork of [Printventory](https://github.com/TechJeeper/Printventory) by TechJeeper Designs, and most of its features started there. Thank you to the Printventory project and its community.

[MIT License](LICENSE.txt)
