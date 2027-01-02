[← README](../README.md)

# Docker

The container, image and data folder keep the name `printventory` from the project PrintSilo is based on.

PrintSilo can be deployed as a Docker container for easy server mode deployment on Linux systems. This is ideal for headless servers or containerized environments.

## Distribution Options

**Option 1: PrintSilo release archive**
- Download `printsilo-docker-${version}.zip` from releases
- Extract the archive and run `docker compose up --build -d`. The supplied Compose file builds PrintSilo locally, binds to `127.0.0.1:5000` and persists the library in `./data`. Back up this directory before updating.

**Option 2: Build from Source**
- Clone the repository and build the Docker image yourself
- See "Building the Docker Image" section below

**Option 3: Upstream Printventory on Docker Hub (different application)**
- Pull and run the pre-built image from Docker Hub
- No need to build from source - see "Pulling from Docker Hub" section below

## Pulling from Docker Hub

If the Printventory Docker image has been published to Docker Hub, you can pull and run it directly without building from source.

### Prerequisites

- [Docker](https://www.docker.com/get-started) installed
- Docker Desktop running (if on Windows/Mac)

### Pulling the Image

**Pull the latest version:**
```bash
docker pull printventory/printventory:latest
```

**Pull a specific version:**
```bash
docker pull printventory/printventory:1.23.0
```

The image is available on Docker Hub at: [https://hub.docker.com/r/printventory/printventory](https://hub.docker.com/r/printventory/printventory)

### Running with Docker Run

**Basic run command:**
```bash
docker run -d \
  --name printventory-server \
  -p 5000:5000 \
  -v ./data:/root/.config/printventory \
  --restart unless-stopped \
  printventory/printventory:latest
```

**With network share mounted (Windows - mapped drive):**
```bash
# Step 1: Map the network share to a drive letter on Windows
net use Z: \\server\share /persistent:yes

# Step 2: Run container with volume mount and STL_HOME environment variable
# Maps Windows Z: drive to /mnt/network-share inside container
docker run -d \
  --name printventory-server \
  -p 5000:5000 \
  -v ./data:/root/.config/printventory \
  -v Z:/:/mnt/network-share:ro \
  -e STL_HOME=/mnt/network-share/models \
  --restart unless-stopped \
  printventory/printventory:latest

# Step 3: Use Linux-style paths in Printventory
# Example: /mnt/network-share/models/myfile.stl
# STL Home is automatically configured via STL_HOME environment variable
```

**With network share mounted (Linux - SMB/CIFS):**
```bash
# Step 1: Mount the network share on the Linux host
sudo mkdir -p /mnt/network-share
sudo mount -t cifs //server/share /mnt/network-share -o username=user,password=pass,uid=$(id -u),gid=$(id -g)

# Step 2: Run container with volume mount and STL_HOME environment variable
# Maps host /mnt/network-share to /mnt/network-share inside container
docker run -d \
  --name printventory-server \
  -p 5000:5000 \
  -v ./data:/root/.config/printventory \
  -v /mnt/network-share:/mnt/network-share:ro \
  -e STL_HOME=/mnt/network-share/models \
  --restart unless-stopped \
  printventory/printventory:latest

# Step 3: Use Linux-style paths in Printventory
# Example: /mnt/network-share/models/myfile.stl
# STL Home is automatically configured via STL_HOME environment variable
```

### Running with Docker Compose

Create a `docker-compose.yml` file (or use the one from the repo / distribution zip):

```yaml
version: '3.8'

services:
  printventory:
    image: printventory/printventory:latest
    # Optional: build from source instead of pulling
    # build:
    #   context: .
    #   dockerfile: Dockerfile
    container_name: printventory-server
    ports:
      - "5000:5000"
      # Let's Encrypt (Settings → HTTPS / SSL) needs port 80:
      # - "80:80"
      # Optional: map 443 to the app when TLS is on:
      # - "443:5000"
    volumes:
      # Persist DB and app data (host ./data → container config dir)
      - ./data:/root/.config/printventory

      # Mount model files (pick one). Use the *container* path in Printventory / STL_HOME.
      # Windows mapped drive: net use Z: \\server\share /persistent:yes
      # - Z:/:/mnt/network-share:ro
      # Linux SMB/CIFS (mount on host first):
      # - /mnt/network-share:/mnt/network-share:ro
      # Local host directory:
      # - /home/user/models:/mnt/models:ro
      # Custom PEM files (optional). Let's Encrypt / self-signed certs live in ./data.
      # - ./certs:/certs:ro
    environment:
      # Headless Chromium / Electron (set by the image; usually leave as-is)
      - DISPLAY=:99
      - PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true
      - PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
      - DCONF_DISABLE=1
      - GIO_USE_VFS=local
      - GIO_USE_VOLUME_MONITOR=unix
      - DBUS_FATAL_WARNINGS=0

      # Auto-configure STL Home (must match a mounted volume).
      # Several directories: comma, semicolon, or newline separated, or a JSON array.
      # - STL_HOME=/mnt/models,/mnt/archive
      # Directories to skip under STL Home (comma-separated container paths)
      # - STL_HOME_EXCLUDE=/mnt/models/cache,/mnt/models/derivatives

      # Preview / memory tuning (optional)
      # - PRINTVENTORY_PREVIEW_3MF_WORKER_MEMORY_MB=512
      # - PRINTVENTORY_PREVIEW_3MF_MAX_FILE_SIZE_MB=200
      # - PRINTVENTORY_MAX_OLD_SPACE_MB=8192

      # Server-side thumbnail GPU: auto (default) | nvidia | swiftshader
      # - PRINTVENTORY_GPU=auto

      # HTTPS: prefer Settings → HTTPS / SSL in the UI. These env vars override the UI.
      # - PRINTVENTORY_TLS_CERT=/certs/fullchain.pem
      # - PRINTVENTORY_TLS_KEY=/certs/privkey.pem
      # - PRINTVENTORY_TLS_CA=/certs/chain.pem

      # NVIDIA (only when using a host GPU — see section below)
      # - NVIDIA_VISIBLE_DEVICES=all
      # - NVIDIA_DRIVER_CAPABILITIES=graphics,compute,utility
    restart: unless-stopped
    # Container memory (host RAM is unused if this is too low)
    mem_limit: 8g
    mem_reservation: 1g
    # NVIDIA GPU passthrough (uncomment with NVIDIA_* env vars above)
    # gpus: all
```

Then run:
```bash
docker compose up -d
```

#### Docker Compose options explained

| Option | What it does |
|--------|----------------|
| `image` | Image to run (`printventory/printventory:latest` or a version tag). |
| `build` | Build from the local `Dockerfile` instead of (or in addition to) pulling. |
| `container_name` | Fixed container name (`printventory-server`) for easy `docker logs` / `docker exec`. |
| `ports` | Maps host → container. `5000:5000` is the app (HTTP or HTTPS). Publish `80:80` for Let's Encrypt HTTP-01. Optional `443:5000` when TLS is on. |
| `volumes` → `./data:...` | Persists the SQLite DB and app config on the host so updates/recreates keep your library. |
| `volumes` → model mounts | Exposes host/network files inside the container. Always use the **container** path (e.g. `/mnt/models`) in the UI and in `STL_HOME`. `:ro` is read-only. |
| `volumes` → `./certs:...` | Optional PEM directory for custom certificates. Let's Encrypt and self-signed files are stored in `./data`. |
| `restart: unless-stopped` | Restarts the container after reboot or crash, unless you stopped it manually. |
| `mem_limit` / `mem_reservation` | Caps / reserves container RAM. Recommend **4GB+** (8g in the example) for large libraries. Host RAM alone does not help if the container is capped low. |
| `gpus: all` | Passes host NVIDIA GPUs into the container (requires NVIDIA Container Toolkit). |

#### Environment variables

| Variable | Purpose |
|----------|---------|
| `STL_HOME` | STL Home scan directories on start (Linux paths inside the container). One path, or several separated by commas, semicolons, or newlines, or a JSON array. |
| `STL_HOME_EXCLUDE` | Directories STL Home scans skip. Comma, semicolon, or newline separated container paths, or a JSON array. Same empty-vs-override rules as `STL_HOME`. |
| `PRINTVENTORY_ENV_OVERRIDES_SETTINGS` | Set to `1` to re-apply env settings on every start (legacy). By default, env fills unset DB settings only. |
| `PRINTVENTORY_GPU` | Server thumbnail WebGL backend: `auto` (default), `nvidia`, or `swiftshader` (CPU). |
| `PRINTVENTORY_PREVIEW_3MF_WORKER_MEMORY_MB` | Memory budget for 3MF preview workers (keep below container RAM). |
| `PRINTVENTORY_PREVIEW_3MF_MAX_FILE_SIZE_MB` | Skip / limit very large 3MF files during preview. |
| `PRINTVENTORY_MAX_OLD_SPACE_MB` | V8 heap size in MB. Defaults scale from the container memory limit; raise if logs show `OOM error in V8: Zone Allocation failed`. |
| `PRINTVENTORY_DB_PATH` | Optional override for the SQLite DB path inside the container. |
| `PRINTVENTORY_TLS_CERT` / `PRINTVENTORY_TLS_KEY` / `PRINTVENTORY_TLS_CA` | Ops override for in-container HTTPS (wins over **Settings → HTTPS / SSL**). Browser uses `https://` and `wss://`. If you terminate TLS at Traefik/Caddy/nginx instead, leave these unset, leave the UI on Off, and configure WebSocket upgrade on the proxy. |
| `NVIDIA_VISIBLE_DEVICES` | Which GPUs the container can see (`all` or a device index). |
| `NVIDIA_DRIVER_CAPABILITIES` | Must include **`graphics`** for WebGL (`graphics,compute,utility`). `compute,utility` alone is enough for `nvidia-smi` but not Chromium. |

**Memory note:** Host RAM (e.g. 96GB) is not used automatically. Unraid/Compose often caps the container. Raise `mem_limit` and, if needed, `PRINTVENTORY_MAX_OLD_SPACE_MB`. Logs showing `OOM error in V8: Zone Allocation failed` are the V8 heap limit, not the host running out of RAM.

### NVIDIA GPU (optional)

Server-side thumbnail jobs render with WebGL inside the container. By default the image uses **SwiftShader** (CPU). To use a host NVIDIA GPU:

1. Install [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) on the host.
2. Pass the GPU into the container **and** enable the `graphics` driver capability (required for WebGL — `compute,utility` alone is not enough):

```yaml
services:
  printventory:
    image: printventory/printventory:latest
    gpus: all
    environment:
      - NVIDIA_VISIBLE_DEVICES=all
      - NVIDIA_DRIVER_CAPABILITIES=graphics,compute,utility
      - PRINTVENTORY_GPU=auto   # or nvidia | swiftshader
```

Alternative Swarm / `deploy` syntax (Compose V2 on a normal Docker Engine host should prefer `gpus: all` plus the env vars above — `deploy.devices` alone does not always enable `graphics`):

```yaml
deploy:
  resources:
    reservations:
      devices:
        - driver: nvidia
          count: all
          capabilities: [gpu]
```

3. Recreate the container (`docker compose up -d --force-recreate`), then open **Help → System Report**:
   - **Client GPU** = your browser (previews)
   - **Server / App GPU** = container WebGL backend + `nvidia-smi`

If System Report still shows SwiftShader while `nvidia-smi` lists a card, `graphics` is usually missing from `NVIDIA_DRIVER_CAPABILITIES`, or the image predates GPU auto-detect.

### Accessing the Server

Once the container is running, access PrintSilo from your browser:

- **Local machine:** `http://localhost:5000`
- **Network access:** `http://<your-ip>:5000`

### Managing the Container

**View logs:**
```bash
docker logs printventory-server
# Follow logs in real-time:
docker logs -f printventory-server
```

**Stop the container:**
```bash
docker stop printventory-server
```

**Start the container:**
```bash
docker start printventory-server
```

**Restart the container:**
```bash
docker restart printventory-server
```

**Remove the container:**
```bash
docker stop printventory-server
docker rm printventory-server
```

**Update to latest version:**
```bash
docker pull printventory/printventory:latest
docker stop printventory-server
docker rm printventory-server
docker run -d --name printventory-server -p 5000:5000 -v ./data:/root/.config/printventory --restart unless-stopped printventory/printventory:latest
```

### Using Network Paths

When running from Docker Hub, remember:
- **Windows UNC paths** (`\\server\share\path`) won't work directly
- **Mount network shares** into the container first (see [Path Mapping Guide](#path-mapping-guide) above)
- **Use Linux-style paths** inside the container: `/mnt/network-share/path/to/file`
- **For automatic scanning**: Configure STL Home using the container path (see [STL Home Setting](#stl-home-setting) section)

### Docker Hub Repository

The Printventory Docker image is available on Docker Hub at:
```
https://hub.docker.com/r/printventory/printventory
```

## Prerequisites

- [Docker](https://www.docker.com/get-started) installed on your Linux system
- [Docker Compose](https://docs.docker.com/compose/install/) (optional, for easier deployment)

## Building the Docker Image

**From distribution package:**
```bash
# Extract the zip file
unzip printsilo-docker-*.zip
cd printsilo-docker-*

# Build the image
docker build -t printventory:latest .
```

**From source repository:**
```bash
# Build the image from project root
docker build -t printventory:latest .
```

## Running with Docker

### Using Docker Run

```bash
docker run -d \
  --name printventory-server \
  -p 5000:5000 \
  -v ./data:/root/.config/printventory \
  --restart unless-stopped \
  printventory:latest
```

### Using Docker Compose (Recommended)

```bash
docker-compose up -d
```

This will:
- Build the image (if not already built)
- Start the container in detached mode
- Map port 5000 to your host
- Create a persistent volume for database and application data
- Configure automatic restart

## Accessing the Server

Once the container is running, access PrintSilo from any browser:

```
http://<your-server-ip>:5000
```

Or if running locally:

```
http://localhost:5000
```

## STL Home Setting

The STL Home setting allows automatic scanning of one or more directories on startup and periodic scanning for new files in Docker mode. This is ideal for keeping your library synchronized with a network share or mounted directory.

### Setting STL Home in Docker Mode

There are two ways to configure STL Home in Docker:

**Option 1: Using Environment Variable (Recommended for Docker)**

You can set STL Home directories directly in your `docker-compose.yml` using the `STL_HOME` environment variable:

```yaml
environment:
  - STL_HOME=/mnt/network-share/models,/mnt/network-share/archive
  - STL_HOME_EXCLUDE=/mnt/network-share/models/cache,/mnt/network-share/models/derivatives
```

A single path still works (`STL_HOME=/mnt/network-share/models`). For several directories, separate paths with commas, semicolons, or newlines, or pass a JSON array. This configures STL Home when the container starts. The list is visible under **Settings → Library folders**.

`STL_HOME` is saved when the directory list is still empty. After you change it in the web UI, that saved list is kept on restart unless `PRINTVENTORY_ENV_OVERRIDES_SETTINGS=1`.

`STL_HOME_EXCLUDE` is the same excluded-directories list as in that dialog. Separate paths the same way, or pass a JSON array. A path can be absolute inside the container or relative to the STL Home directory being scanned. The list is saved when it is still empty (`[]`). After you change it in the web UI, that saved list is kept on restart unless `PRINTVENTORY_ENV_OVERRIDES_SETTINGS=1`.

**Option 2: Using the Web Interface**

1. **Ensure your files are mounted** into the container (see [Path Mapping Guide](#path-mapping-guide) above)
2. **Access the PrintSilo web interface** at `http://<your-server-ip>:5000` or `http://localhost:5000`
3. **Navigate to Settings → Library folders**
4. **Add each directory using the container path format:**
   - Use Linux-style absolute paths (e.g., `/mnt/network-share/models`)
   - Each path must match a mounted volume in your Docker configuration
   - Example: If you mounted `Z:/:/mnt/network-share:ro`, use `/mnt/network-share/path/to/models`
   - Add another row for each extra library
5. **Configure the Update Frequency** (default: 60 minutes):
   - This determines how often the STL Home directories are automatically scanned for new files
   - Range: 1-1440 minutes (1 minute to 24 hours)
   - Recommended: 60-120 minutes for most use cases
6. **Click Save**

**Note**: If you set `STL_HOME` via environment variable, you can still adjust the Update Frequency through the web interface. The environment variable fills the directory list when it is still empty.

### How It Works in Docker

- **On Container Startup**: When the PrintSilo container starts, it automatically scans every STL Home directory that is configured
- **Periodic Scanning**: The container scans each STL Home directory at the configured interval
- **Path Requirements**: 
  - Must use Linux-style absolute paths starting with `/`
  - Path must correspond to a mounted volume in your Docker configuration
  - Example: If volume mount is `- Z:/:/mnt/network-share:ro`, use `/mnt/network-share/path` in STL Home
- **Background Scanning**: Periodic scans run in the background and won't disrupt the web interface
- **Path Validation**: Paths are validated when saved - ensure the path exists inside the container

### Example Configuration

**docker-compose.yml:**
```yaml
version: '3.8'

services:
  printventory:
    image: printventory/printventory:latest
    container_name: printventory-server
    ports:
      - "5000:5000"
    volumes:
      - ./data:/root/.config/printventory
      - Z:/:/mnt/network-share:ro  # Windows mapped drive
    environment:
      - STL_HOME=/mnt/network-share/models,/mnt/network-share/archive
      - STL_HOME_EXCLUDE=/mnt/network-share/models/cache,/mnt/network-share/models/derivatives
    restart: unless-stopped
```

**Result:**
- STL Home is automatically set to `/mnt/network-share/models` and `/mnt/network-share/archive` on container startup
- The setting will be visible in **Settings → Library folders** in the web interface
- Update Frequency can be configured via the web interface (default: 60 minutes)
- This scans `Z:\models` and `Z:\archive` on the Windows host every 60 minutes (or your configured interval)

### Clearing STL Home

To disable automatic scanning, remove every directory from the list and save. This stops both startup and periodic scanning.

## Managing the Container

**View logs:**
```bash
docker logs printventory-server
# or with docker-compose:
docker-compose logs -f
```

**Stop the container:**
```bash
docker stop printventory-server
# or with docker-compose:
docker-compose down
```

**Start the container:**
```bash
docker start printventory-server
# or with docker-compose:
docker-compose up -d
```

**Restart the container:**
```bash
docker restart printventory-server
# or with docker-compose:
docker-compose restart
```

## Data Persistence

The Docker setup uses a local bind mount (`./data`) to persist your database and application data on the host filesystem. This ensures your data survives container restarts and image updates, and gives you direct access to the database files.

**Database location:**
- The database is stored in the `./data` directory (relative to your `docker-compose.yml` file)
- This directory is created automatically when you start the container
- All database files and application data are stored here

**Backup the data:**
```bash
# On Linux/Mac
tar czf printventory-backup.tar.gz -C ./data .

# On Windows (PowerShell)
Compress-Archive -Path .\data\* -DestinationPath printventory-backup.zip
```

**Restore from backup:**
```bash
# On Linux/Mac
mkdir -p ./data
tar xzf printventory-backup.tar.gz -C ./data

# On Windows (PowerShell)
Expand-Archive -Path printventory-backup.zip -DestinationPath .\data
```

**Migrating from named volume to local directory:**
If you previously used a named volume and want to migrate to the local directory:
```bash
# Stop the container
docker-compose down

# Copy data from old volume to new location
docker run --rm -v printventory-data:/source -v ${PWD}/data:/dest alpine sh -c "cp -r /source/. /dest/"

# Start with new configuration
docker-compose up -d
```

## Path Mapping Guide

Docker volumes allow you to map paths from your host machine (or network shares) into the container. Understanding this mapping is crucial for configuring PrintSilo to access your files.

### Understanding Volume Mounts

Docker volume mounts use the format: `host-path:/container-path:options`

- **host-path**: The path on your host machine (or a mapped network drive)
- **/container-path**: The path inside the container where files will appear
- **options**: Mount options like `ro` (read-only) or `rw` (read-write)

**Important**: When using paths in PrintSilo, you must use the **container path** (`/container-path`), not the host path. The container path is what PrintSilo sees inside the Docker environment.

### Quick Reference Table

| Host Path Type | Docker Volume Syntax | Container Path to Use in PrintSilo |
|----------------|---------------------|--------------------------------------|
| Windows mapped drive (Z:) | `- Z:/:/mnt/network-share:ro` | `/mnt/network-share/path/to/file` |
| Linux mounted SMB share | `- /mnt/network-share:/mnt/network-share:ro` | `/mnt/network-share/path/to/file` |
| Local Linux directory | `- /host/path:/mnt/models:ro` | `/mnt/models/path/to/file` |
| Windows local directory | `- C:/models:/mnt/models:ro` | `/mnt/models/path/to/file` |

### Step-by-Step: Windows Docker Desktop

1. **Map the network share to a drive letter:**
   ```bash
   net use Z: \\server\share /persistent:yes
   ```
   This makes the network share available as drive `Z:` on Windows.

2. **Add the volume mount to docker-compose.yml:**
   ```yaml
   volumes:
     - ./data:/root/.config/printventory
     - Z:/:/mnt/network-share:ro
   ```
   This maps Windows drive `Z:` to `/mnt/network-share` inside the container.

3. **Use the container path in PrintSilo:**
   - When scanning or setting STL Home, use: `/mnt/network-share/path/to/files`
   - Do not use the Windows path (`Z:\path\to\files`) or UNC path (`\\server\share\path`)

### Step-by-Step: Linux Host

1. **Install CIFS utilities (if mounting SMB shares):**
   ```bash
   sudo apt-get update
   sudo apt-get install cifs-utils
   ```

2. **Mount the network share on the host:**
   ```bash
   sudo mkdir -p /mnt/network-share
   sudo mount -t cifs //server/share /mnt/network-share -o username=user,password=pass,uid=$(id -u),gid=$(id -g)
   ```

3. **Add the volume mount to docker-compose.yml:**
   ```yaml
   volumes:
     - ./data:/root/.config/printventory
     - /mnt/network-share:/mnt/network-share:ro
   ```
   This maps the host mount point to the same path inside the container.

4. **Use the container path in PrintSilo:**
   - When scanning or setting STL Home, use: `/mnt/network-share/path/to/files`
   - The path inside the container matches the host path in this example

## Network Shares and File Access

**In Docker containers**, you cannot directly access Windows UNC paths (`\\server\share\path`). Instead, you need to mount network shares into the container.

### Option 1: Mount SMB/CIFS Share (Recommended)

1. **Install CIFS utilities on the Docker host:**
   ```bash
   sudo apt-get update
   sudo apt-get install cifs-utils
   ```

2. **Create a mount point and mount the share:**
   ```bash
   sudo mkdir -p /mnt/network-share
   sudo mount -t cifs //server/share /mnt/network-share -o username=youruser,password=yourpass,uid=$(id -u),gid=$(id -g)
   ```

3. **Add the mount to docker-compose.yml:**
   ```yaml
   volumes:
     - ./data:/root/.config/printventory
     - /mnt/network-share:/mnt/network-share:ro
   ```

4. **Use Linux-style paths** in PrintSilo:
   - Format: `/mnt/network-share/path/to/files`
   - The application will automatically detect Docker and accept absolute paths

### Option 2: Mount Local Directory

If your files are on the Docker host machine:

```yaml
volumes:
  - ./data:/root/.config/printventory
  # Maps host /host/path/to/models to /mnt/models inside container
  - /host/path/to/models:/mnt/models:ro
```

**Usage in PrintSilo:**
- Use the container path: `/mnt/models/subdirectory`
- Do not use the host path (`/host/path/to/models/subdirectory`)

### Option 3: Persistent SMB Mount (Auto-mount on boot)

To automatically mount on host reboot, add to `/etc/fstab`:

```
//server/share /mnt/network-share cifs username=user,password=pass,uid=1000,gid=1000,iocharset=utf8,file_mode=0777,dir_mode=0777 0 0
```

**Note:** When running in Docker, the application automatically detects the container environment and accepts Linux-style absolute paths (starting with `/`) instead of requiring UNC paths.

### Troubleshooting Path Mapping Issues

**Files not found in PrintSilo:**
- Verify the volume mount is correct: `docker inspect printventory-server | grep -A 10 Mounts`
- Check that the container path matches what you're using in PrintSilo
- Ensure the host path exists and is accessible
- For network shares, verify the share is mounted on the host before starting the container

**Permission errors:**
- Check file permissions on the host: `ls -la /mnt/network-share`
- Ensure the mount includes appropriate `uid` and `gid` options for Linux mounts
- For read-only mounts, verify `:ro` flag is set if you only need read access

**Path format errors:**
- Remember: Always use the **container path** (e.g., `/mnt/network-share/path`), not the host path
- Container paths must start with `/` (Linux-style absolute paths)
- UNC paths (`\\server\share`) will not work inside Docker containers

## Troubleshooting

**Container won't start:**
- Check logs: `docker logs printventory-server`
- Verify port 5000 is not in use: `netstat -tuln | grep 5000`
- Ensure Docker has sufficient resources (memory, CPU)

**Can't access the web interface:**
- Verify the container is running: `docker ps`
- Check firewall rules allow port 5000
- Verify port mapping: `docker port printventory-server`

**Database issues:**
- Ensure the `./data` directory has write permissions
- Check that the directory exists: `ls -la ./data` (Linux/Mac) or `dir .\data` (Windows)
- Verify the bind mount: `docker inspect printventory-server | grep -A 10 Mounts`

## Resource Requirements

- **Minimum**: 512MB RAM, 1 CPU core
- **Recommended**: 2GB RAM, 2 CPU cores
- **Disk**: At least 1GB for the image and dependencies, plus space for your database
