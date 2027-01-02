[← README](../README.md)

# Development

## Building from source

### Prerequisites

Before building PrintSilo from source, ensure you have the following installed:

- [Node.js](https://nodejs.org/) 22.12 or later
- [npm](https://www.npmjs.com/)
- [Git](https://git-scm.com/)
- Platform-specific build tools:
  - **Windows**: Visual Studio Build Tools with C++ development workload
  - **macOS**: Xcode Command Line Tools (`xcode-select --install`)

### Clone the Repository

```bash
git clone https://github.com/TargiX/PrintSilo.git
cd PrintSilo
```

### Install Dependencies

Install all required dependencies:

```bash
npm install
```

This will also run the `postinstall` script to install app-specific dependencies (including native modules like `better-sqlite3`).

### Development Mode

To run the application in development mode:

```bash
npm start
```

This will launch the Electron application.

### Building for Production

#### Build for All Platforms

To build the application for both macOS and Windows:

```bash
npm run build
```

#### Build for macOS Only

To build a universal macOS application (Intel and Apple Silicon):

```bash
npm run build:mac
```

#### Build for Windows Only

To build for Windows:

```bash
npm run build:win
```

#### Build for Linux AppImage (from Windows)

To build a Linux AppImage from Windows, you need either WSL (Windows Subsystem for Linux) or Docker:

**Prerequisites:**
- **Option 1 (Recommended)**: WSL with Node.js installed
  - Install WSL: `wsl --install`
  - Install Node.js in WSL: `wsl sudo apt-get update && wsl sudo apt-get install -y nodejs npm`
- **Option 2**: Docker Desktop
  - Install from: https://www.docker.com/products/docker-desktop

**Build Command:**

```bash
npm run build:linux
```

Or using PowerShell:

```powershell
.\scripts\build-linux-appimage.ps1
```

The script will automatically detect and use WSL if available, otherwise it will fall back to Docker. The AppImage will be generated in the `dist` directory.

**Note**: The first build may take longer as dependencies need to be installed in the Linux environment.

All build outputs will be generated in the `dist` directory.

## Application structure

### Core Files
- `main.js` - Main Electron process and application logic
- `renderer.js` - Renderer process for UI interactions and model management
- `preload.js` - Preload script for secure IPC communication between main and renderer
- `index.html` - Main application UI structure
- `styles.css` - Application styling

### Feature Modules
- `aitagging.js` - AI-powered tagging functionality
- `search.js` - Search and filtering implementation
- `folder-tree.js` / `folder-tree-lib.js` - Folder tree picker and catalog folder forest
- `sidebar-layout.js` - Collapsible sidebar filters vs model details; drag-resize sidebar and Folders panel widths
- `slicer.js` - 3D model slicing and thumbnail generation
- `guide.js` - Interactive guide system
- `scan-worker.js` - Background worker for directory scanning

### Build & Configuration
- `package.json` - Project configuration and dependencies
- `playwright.config.js` - Testing configuration
- `installer.nsh` - Windows installer customizations

## Technology

- **Electron** - Desktop application framework
- **better-sqlite3** - SQLite database for data storage
- **Three.js** - 3D model rendering and preview
- **Fuse.js** - Fuzzy search functionality
- **OpenAI** - AI tagging features
- **Puppeteer** - Browser automation for certain features

## Database

PrintSilo uses SQLite (via `better-sqlite3`) for data storage. The database file (`printventory.db`) is created in the user's application data directory and stores:
- Model metadata (name, path, size, dates)
- Thumbnails (as base64 or file references)
- Tags, designers, print status, notes, and other custom fields
- Relationships between models
