[← README](../README.md)

# Server mode

PrintSilo can run in **Server Mode**, allowing you to access your 3D model library from any device on your local network through a web browser. This is particularly useful for accessing your collection from multiple computers or devices without installing the application on each one.

## What is Server Mode?

Server Mode runs PrintSilo as an HTTP server on port 5000, making it accessible from any device on your local network through a web browser. The application interface is served via HTTP, and all functionality remains available remotely.

## Starting Server Mode

To start PrintSilo in Server Mode, launch it with the `--server` flag:

**Windows:**
```bash
PrintSilo.exe --server
```

**macOS:**
```bash
/Applications/PrintSilo.app/Contents/MacOS/PrintSilo --server
```

**Linux (.deb):**
```bash
printsilo --server
```

The server will start and continue running until you close the application. You'll see console output indicating the server is running:
```
Printventory server mode started
Server running at http://0.0.0.0:5000
Access from remote browsers: http://<your-ip>:5000
Server mode requires UNC paths for all file operations
```

## Accessing the Server

Once started, you can access PrintSilo from any browser on your network:

```
http://<your-computer-ip>:5000
```

For example, if your computer's IP address is `192.168.1.100`:
```
http://192.168.1.100:5000
```

## Important Requirements

- **Path Requirements**: 
  - **Windows Server Mode**: Requires UNC (Universal Naming Convention) paths for all file operations
    - UNC paths use the format: `\\server\share\path\to\file`
    - Local drive paths (C:\, D:\, etc.) will **not work** in Server Mode
  - **Docker/Linux Server Mode**: Uses Linux-style absolute paths (e.g., `/mnt/network-share/path/to/file`)
    - Network shares must be mounted into the container (see [Docker Deployment](docker.md))
- **Network Access**: The server listens on all network interfaces (0.0.0.0) on port 5000
- **Firewall**: You may need to allow PrintSilo through your firewall to access it from other devices
- **Network Security**: Server Mode is designed for local network use. For production deployments, consider additional security measures
- **HTTPS / SSL**: Open **Settings → HTTPS / SSL** to use custom PEM files, a self-signed LAN certificate, or Let's Encrypt (public DNS + inbound port 80). In server/Docker mode you can also set the **listen port** (default 5000; `https://` and `wss://` on that port). `PRINTVENTORY_PORT` seeds the port when unset. `PRINTVENTORY_TLS_*` environment variables override the certificate UI. Reverse proxies should leave in-app TLS off and upgrade WebSockets.
- **STL Home Setting**: The STL Home setting follows the same path format rules as regular scanning. See the [STL Home Setting](#stl-home-setting) section below for details on automatic and periodic scanning.

## Use Cases

- Access your model library from multiple computers on the same network
- Browse your collection from tablets or mobile devices
- Share your library with others on your local network
- Centralized model management for a team or workshop

## Docker Deployment

PrintSilo can also be deployed as a Docker container for Linux server mode deployment. See the [Docker Deployment](docker.md) section for detailed instructions.

## Proxmox VE (LXC)

On a Proxmox VE host, use [`scripts/proxmox/setup-printventory-lxc.sh`](../scripts/proxmox/setup-printventory-lxc.sh) to create an unprivileged Debian LXC (nesting + keyctl for Docker), install Docker, and run the Printventory image from Docker Hub.

```bash
# From the Proxmox node shell (copy the script up first, or curl it from your clone/release)
bash setup-printventory-lxc.sh --yes
bash setup-printventory-lxc.sh --ctid 120 --memory 8192 --models /mnt/pve/data/stl
```

Defaults are 4 cores / 8 GB RAM / 20 GB disk / port 5000. Use `--install-only --ctid <id>` to deploy into an existing CT, and `--help` for all options.

## STL Home Setting

The STL Home setting allows automatic scanning of one or more directories on startup and, in server mode, periodic scanning for new files. This is particularly useful for keeping your library up-to-date automatically.

### Setting STL Home in Server Mode

1. Access the PrintSilo web interface at `http://<your-ip>:5000`
2. Navigate to **Settings → Library folders**
3. Add each directory:
   - **Windows Server Mode**: Use UNC path format (e.g., `\\server\share\models`)
   - The path must be accessible from the server machine
   - Add another row for each extra library
4. Configure the **Update Frequency** (default: 60 minutes):
   - This determines how often the STL Home directories are automatically scanned for new files
   - Range: 1-1440 minutes (1 minute to 24 hours)
5. Click **Save**

### How It Works

- **On Startup**: When PrintSilo starts in server mode, it automatically scans every configured STL Home directory
- **Periodic Scanning**: In server mode, PrintSilo scans each STL Home directory at the configured interval
- **Path Requirements**: STL Home paths follow the same format rules as regular scanning:
  - **Windows Server Mode**: Must use UNC paths (`\\server\share\path`)
  - Paths are validated when saved
- **Background Scanning**: Periodic scans run in the background and won't disrupt the web interface

### Clearing STL Home

To disable automatic scanning, remove every directory from the list and save. This stops both startup and periodic scanning.
