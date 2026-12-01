![Buncaster](docs/assets/buncaster-cover.png)

# Buncaster (BunRadio)

Buncaster is an internet radio server built with **Bun** and **FFmpeg**. It receives live audio from OBS Studio over SRT, serves MP3 and Opus streams over HTTP, and can play music from a local folder when the live source disconnects.

[Visit the Buncaster website and try the visualizer](https://srsergi0.github.io/Buncaster/).

---

## Quick start

### Automated installer

The installer checks whether FFmpeg can receive SRT and installs a compatible package when needed. The desktop installer downloads the CLI and dashboard from [GitHub Releases](https://github.com/srsergi0/Buncaster/releases).

**Windows.** Install from PowerShell with one command.

```powershell
& ([scriptblock]::Create((irm 'https://raw.githubusercontent.com/srsergi0/Buncaster/main/install.ps1')))
```

**Linux, macOS, and Android (Termux).** Install from Bash with one command. From WSL or Git Bash, this command installs the native Windows executable.

```bash
curl -fsSL https://raw.githubusercontent.com/srsergi0/Buncaster/main/install.sh | bash
```

Open a new terminal and run **`buncaster`**. If you installed from WSL, run the command in a Windows terminal.

`buncaster` checks GitHub for the latest stable release at startup and applies an available update before launching. If the check or download fails, it starts the installed version. Run `buncaster --version` to see the active version. If you installed v1.0.3 or earlier, run the installer once to enable updates.

Linux uses the distribution's package manager and may ask for your `sudo` password. On macOS, the installer requires Homebrew to install `ffmpeg-full`. Windows uses WinGet if a compatible FFmpeg is unavailable. Desktop binaries target x86-64 and ARM64 on Linux (glibc or musl), macOS, and Windows. The CLI prints the dashboard and OBS URLs at startup.

### Docker

The [published image](https://github.com/users/srsergi0/packages/container/package/buncaster) targets Linux x86-64 and includes FFmpeg. For a local setup, publish the web and SRT ports on loopback. The server transmits silence until OBS connects.

```bash
docker run --rm -p 127.0.0.1:8080:8080 -p 127.0.0.1:1936:1936/udp ghcr.io/srsergi0/buncaster:latest
```

To play music between live broadcasts, create a local `musica` directory and put audio files in it:

```bash
docker run --rm \
  -p 127.0.0.1:8080:8080 -p 127.0.0.1:1936:1936/udp \
  -v "$PWD/musica:/app/musica:ro" -e FALLBACK_SOURCE=/app/musica \
  ghcr.io/srsergi0/buncaster:latest
```

### From source

Install Git, Bun, and FFmpeg with SRT support. Run the commands below from a terminal. The `-y` flag starts the server without prompts. Run `bun run start` for the interactive setup.

```bash
git clone https://github.com/srsergi0/Buncaster.git
cd Buncaster
bun install --frozen-lockfile
bun run start -y
```

Open `http://127.0.0.1:8080/` for the dashboard.

Choose **Pulso**, **Órbita**, or **Prisma** in the signal analyzer. Start the monitor to let the audio drive the animation. You can turn the monitor volume down to zero and keep the visualization running.

Use **Elegir archivos** or drag tracks into the library to add them to the queue. **Elegir carpeta de respaldo** uploads the supported audio files in a folder and uses them between live broadcasts. Each load accepts up to 250 audio files and 100 MiB. Uploads are saved under `buncaster-uploads/` in the server's working directory. For a dashboard reached remotely, enter the server's stream key under **Acceso al servidor** before uploading.

### Termux (Android)

See the [Termux guide](docs/TERMUX.md) for installing Bun and FFmpeg on Android. Use the SRT settings in this README for OBS.

---

## Configuration and CLI options

Buncaster accepts CLI flags and environment variables for unattended deployments.

```bash
bun run start -p 8080 -s 1936 -y    # Set the HTTP and SRT ports explicitly
bun run start --help                # List CLI flags
```

| Aspect | Default Behavior | Environment Variable | CLI Flag |
|--------|------------------|----------------------|----------|
| Web dashboard | TCP 8080 | `DASHBOARD_PORT` / `PORT` | `-d`, `--dashboard-port` |
| HTTP streams | Same port as the dashboard | `OUTPUT_PORT` / `STREAM_PORT` | `-o`, `--output-port` |
| OBS ingest (SRT) | UDP 1936 | `SRT_PORT` | `-s`, `--srt-port` |
| Interactive prompts | Enabled for the source CLI | `NO_PROMPT=true` | `-y`, `--yes`, `--no-prompt` |
| Stream key | Generated on startup unless set | `RTMP_STREAM_KEY` | |
| Music fallback | Empty source, so silence plays off-air | `FALLBACK_SOURCE` | |
| Opus output | Enabled at 96 kbps | `ENABLE_OPUS_TIER`, `OPUS_TIER_BITRATE_KBPS` | |

Use `-p` or `--port` to set both HTTP ports. See [`.env.example`](.env.example) for more settings.

### Stream Endpoints

| URL | Format at the default settings |
| --- | --- |
| `http://127.0.0.1:8080/mp3` | MP3, 320 kbps |
| `http://127.0.0.1:8080/opus` | Ogg Opus, 96 kbps |

If you configure a separate output port, use it for both audio URLs. The dashboard and control API use the dashboard port.

---

## 🎛️ Engine tuning (Bloom 2.0 roundtable)

Measured rationale for every flag: [docs/ENGINE-ROUNDTABLE.md](docs/ENGINE-ROUNDTABLE.md).

| Variable | Default | Effect |
|----------|---------|--------|
| `PREBUFFER_SECONDS` | `0` | Positive values size the join buffer per tier in seconds (`seconds × tier kbps × 125` bytes). `0` uses `PREBUFFER_BYTES`, which defaults to 8 KiB with low latency enabled and 64 KiB otherwise. |
| `LOUDNESS_NORMALIZATION` | `false` | Per-track static gain toward `LOUDNESS_TARGET_LUFS` (ITU-R BS.1770 / EBU R128 measurement, cached). No compression/limiting. |
| `LOUDNESS_TARGET_LUFS` | `-16` | Integrated loudness target. |
| `LOUDNESS_TRUE_PEAK_DBTP` | `-1` | Gain is capped so the track's true peak stays at or below this ceiling. |
| `LOUDNESS_MAX_GAIN_DB` | `12` | Maximum positive gain (quiet tracks / TTS). |
| `SMART_TRANSITIONS` | `false` | Skips leading digital silence and starts the crossfade where the trailing silence begins (same analysis pass). |
| `SILENCE_THRESHOLD_DB` | `-50` | Silence threshold for `SMART_TRANSITIONS`. |
| `ANALYSIS_PRESCAN` | `true` | With loudness/smart enabled, analyse the whole fallback folder in the background (`nice`, 1 thread, one file at a time). |
| `ANALYSIS_CACHE_FILE` | `.analysis-cache.json` | Analysis cache (path + mtime). Mount it on a volume to keep it across container recreations. |
| `CROSSFADE_SAMPLE_CLOCK` | `true` | Crossfade timed by samples (not wall clock) + lossless deck handover. `false` restores the old behaviour. |
| `DECK_FFLAGS_NOBUFFER` | `false` | `true` restores the old `-fflags nobuffer` on deck ffmpeg (which drops ~1.2 s at the start of every MP3). |
| `FALLBACK_STALL_SECONDS` | `5` | Skip to the next track if no PCM reached the encoder for N s while not live (hung deck). `0` disables. |
| `ENCODER_SUPERVISION` | `true` | Restart the Opus encoder with exponential backoff (1 s → 30 s) if it dies or stops emitting pages for 10 s. |

### ⚙️ Eficiencia "Bun way" (medido en [docs/ENGINE-BUN-WAY.md](docs/ENGINE-BUN-WAY.md))

| Variable | Default | Efecto |
|----------|---------|--------|
| `ENCODER_BATCH_MS` | `100` | Agrupa el PCM hacia LAME y ffmpeg-opus en bloques de N ms (máx. 500). **Mismos bytes de salida** (verificado: MP3 sha256 idéntico, paquetes Opus idénticos con cualquier troceado); ~4× menos syscalls y envíos por oyente `/mp3`. Añade ≤ N ms de latencia. `0` = comportamiento anterior (un write por trozo del deck). |
| `USE_NATIVE_DECODE` | `auto` | Ahora **sí** decodifica los decks en proceso (libavcodec vía FFI; el cableado se perdió en `e44120e`). PCM byte a byte igual que `ffmpeg … -f s16le -ar 48000 -ac 2` y mismo ritmo que `-re`. Quita un proceso ffmpeg por canción. Solo con libavformat 60 (ffmpeg 6.x, offsets verificados) y Bun ≥ 1.3; ganancia/salto del análisis, URLs remotas y `DECK_FFLAGS_NOBUFFER=true` siguen en ffmpeg. `false` = ffmpeg CLI siempre. |
| `MP3_ON_DEMAND` | `false` | Sin oyentes `/mp3` durante 30 s deja de codificar MP3 (LAME 320k ≈ 3,3 % de un núcleo 24/7). Guarda un historial PCM del tamaño del prebuffer mp3 y, cuando llega un oyente, lo codifica a ~30× tiempo real: recibe la misma ráfaga de prebuffer que hoy. Coste: ~1,3 s de CPU repartidos al despertar en frío (con `PREBUFFER_BYTES=1572864`) y ~7,5 MB de RAM para el historial. |
| `SRT_ON_DEMAND` | `false` | No mantiene un `ffmpeg` SRT escuchando en reposo (≈ 1,5 % de un núcleo y 36 MB sin nadie emitiendo): un socket UDP de Bun espera el primer paquete y entonces lanza el listener. El emisor tarda ~0,3 s más en entrar en directo (un reintento de handshake). Un paquete suelto sin audio en 15 s vuelve a reposo. |

### 📡 MoQ / WebTransport (medido en [docs/ENGINE-MOQ.md](docs/ENGINE-MOQ.md))

Canal opcional de **baja latencia** (Media over QUIC). El motor codifica Opus en proceso mediante libopus y lo publica a un relay que sirve audio por WebTransport sobre UDP. En el banco de pruebas de Bloom se midieron **0,33–0,36 s** de extremo a extremo en Chromium. La prueba HTTP con `/opus` y el prebuffer de producción dio **63,6 s**. El reproductor usa `/opus` como respaldo HTTP. [Relay](https://github.com/moq-dev/moq) · [Configuración y mediciones](docs/ENGINE-MOQ.md)

| Variable | Default | Efecto |
|----------|---------|--------|
| `MOQ_ENABLED` | `false` | Activa el canal MoQ (requiere `libopus.so.0` y el relay). Sin oyentes MoQ no codifica nada. |
| `MOQ_RELAY_URL` | `http://moq-relay:4434` | Dónde publica el motor (WebSocket interno del relay). |
| `MOQ_PUBLIC_URL` | `` (→ `https://<Host>:4433`) | URL WebTransport que se da al navegador. |
| `MOQ_PATH` / `MOQ_BROADCAST` | `bloom` / `radio.hang` | Ruta (root del JWT) y nombre del broadcast hang. |
| `MOQ_OPUS_BITRATE_KBPS` | `128` | Bitrate Opus del canal MoQ (el HTTP sigue con `OPUS_TIER_BITRATE_KBPS`). |
| `MOQ_OPUS_FRAME_MS` | `20` | 20/40/60 ms. 60 ms ≈ −40 % de CPU en el relay, +40 ms de latencia y peor ante pérdidas (medido). |
| `MOQ_OPUS_FEC` / `MOQ_OPUS_PACKET_LOSS_PERC` | `false` / `0` | FEC en banda: fuerza modo híbrido; PEAQ 128k de −0,43 a −2,14. No usar con música. |
| `MOQ_GROUP_MS` | `100` | Audio por grupo MoQ (= un stream QUIC). Grupos de 1 s: menos CPU pero cortes de 0,5–1 s con pérdidas. |
| `MOQ_MAX_AGE_MS` | `1000` | Edad máxima de un grupo no-último antes de que el relay lo salte. |
| `MOQ_CLIENT_TARGET_MS` | `250` | Jitter buffer objetivo del cliente (en `/moq/session`). |
| `MOQ_CERT_DIR` | `/moq-secrets` | Volumen compartido con el relay: `cert.pem`/`key.pem` (activo), `next.*` y `publish.jwk`. Claves 0600. |
| `MOQ_CERT_DAYS` / `MOQ_CERT_ROTATE_DAYS` | `10` / `5` | Validez y rotación del certificado ECDSA P-256 autofirmado. La configuración limita la validez a 13 días. |
| `MOQ_CERT_NAMES` | `localhost` | SAN del certificado (DNS/IPv4, comas). |
| `MOQ_SECRETS_UID` | `10001` | Dueño de los secretos (usuario del relay) si el motor corre como root. |
| `MOQ_FALLBACK_URL` | `/opus` | Stream HTTP de respaldo del cliente. |
| `MOQ_LATENCY_PROBE` | `false` | Solo pruebas: `POST /admin/api/moq/probe` inyecta un tono marcador en la entrada del motor. |

Rutas: `GET /moq/session` (URL, hashes de certificado, fallback; sin secretos), `GET /moq/player.js`, `GET /moq/demo`. Métricas: `radio_moq_*`; bloque `moq` en `/status`.

Métricas nuevas: `radio_deck_decodes_total{engine}`, `radio_mp3_encoder_active`, `radio_mp3_encoder_wakeups_total`, `radio_srt_armed`, `radio_srt_wakeups_total`; bloque `engine.bunWay` en `/status`.

New observability: `/status` and `/health` include an `engine` block (current track loudness/gain, prebuffer seconds per tier, join backlog, dead air, crossfade results, encoder restarts). `/metrics` adds `radio_dead_air_seconds_total`, `radio_digital_silence_seconds_total`, `radio_fallback_stall_restarts_total`, `radio_opus_encoder_restarts_total`, `radio_crossfades_total{result}`, `radio_prebuffer_seconds{tier}`, `radio_listener_join_backlog_seconds_*`, `radio_audio_clock_drift_seconds`.

---

## 📡 OBS Studio (Live SRT Ingestion)

1. Open **OBS Studio → Settings → Stream** and choose **Custom…** under **Service**.
2. Paste the SRT URL printed by the CLI into **Server**. For OBS on the same machine, it has this form.
   ```text
   srt://127.0.0.1:1936?streamid=live/YOUR_STREAM_KEY
   ```
3. Leave the **Stream Key** field empty. The URL already contains the SRT stream ID.
4. Select **Start Streaming**.

For OBS on a separate machine, replace `127.0.0.1` with the server's address and make UDP port `1936` reachable from OBS. For Docker, publish the SRT port on the interface that OBS can reach.

---

## 🔌 REST API & Queue Management

| Endpoint | Method | Auth | Description |
|----------|--------|------|-------------|
| `/mp3`, `/opus` | GET, HEAD | Public | Continuous audio streams |
| `/api/now-playing`, `/api/current-track` | GET | Public | Live status and current track metadata |
| `/health` | GET | Public | Health check with RAM usage, process state, and diagnostics |
| `/status` | GET | Public | Real-time station metrics (JSON) |
| `/metrics` | GET | Public | Prometheus-compatible metrics |
| `/api/queue` | GET | Admin | Retrieve current ordered playback queue |
| `/api/queue/add` | POST | Admin | Enqueue track (`{"file": "musica/track.mp3"}`) |
| `/api/queue/remove` | POST | Admin | Remove by zero-based index (`{"index": 0}`) or exact queued path (`{"file": "musica/track.mp3"}`) |
| `/api/queue/move` | POST | Admin | Reorder track in queue (`{"from": 2, "to": 0}`) |
| `/api/queue/clear` | POST | Admin | Clear entire playback queue |
| `/api/skip` | POST | Admin | Skip the current fallback track |
| `/api/fallback` | POST | Admin | Set the music folder (`{"folder": "musica/rock"}`) or select live-only mode (`{"folder": ""}`) |
| `/api/stop` | POST | Admin | Graceful server shutdown |

---

## Health and observability

```bash
curl -fsS http://127.0.0.1:8080/health
curl -fsS http://127.0.0.1:8080/status
curl -fsS http://127.0.0.1:8080/metrics
```

Check the JSON `status` field in `/health` for `ok` or `degraded`. That response also reports memory in MiB, listener counts, and the audio clock. Docker checks whether the endpoint responds every 30 seconds.

---

## 🔒 Security & Access Control

Set `ADMIN_PASSWORD` before exposing the dashboard port. With a password set, the admin API accepts HTTP Basic authentication (`ADMIN_USER`, which defaults to `admin`, and `ADMIN_PASSWORD`) or `Authorization: Bearer <RTMP_STREAM_KEY>`. An empty `ADMIN_PASSWORD` leaves the admin API open.

The `/mcp` endpoint always requires the stream key as a Bearer token. Audio streams, now-playing metadata, and health and metrics endpoints are public. With separate HTTP ports, the output listener serves only `/mp3`, `/opus`, `/health`, `/status`, and `/metrics`.

---

## 🤖 MCP Integration (AI Assistants)

BunRadio includes a Model Context Protocol (MCP) server allowing direct control from Claude Desktop, Cursor, or Windsurf:

```json
{
  "mcpServers": {
    "bunradio": {
      "url": "http://localhost:8080/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_STREAM_KEY"
      }
    }
  }
}
```

The MCP server exposes `get_status`, `get_queue`, `push_to_queue`, `remove_from_queue`, `clear_queue`, `move_in_queue`, `skip_track`, `shuffle_playlist`, `list_files`, and `toggle_fallback`.

---

## 📚 Technical Documentation

Explore in-depth architectural audits and performance reports in the [`docs/`](docs/) directory:
- [docs/ENGINE-BUN-WAY.md](docs/ENGINE-BUN-WAY.md): modelo de costes medido (CPU, memoria, copias, syscalls) y las optimizaciones con su antes/después.
- [docs/ENGINE-MOQ.md](docs/ENGINE-MOQ.md): canal Media over QUIC / WebTransport (sidecar moq-relay, cliente WebCodecs, certificados efímeros), glass-to-glass medido y despliegue.
- [docs/PERFORMANCE.md](docs/PERFORMANCE.md): Memory profiles, Audio Ring Buffer, and benchmarks.
- [docs/SRC2.md](docs/SRC2.md) & [docs/IMPLEMENTACION.md](docs/IMPLEMENTACION.md): Architectural audit, FFI memory bounds, and state machines.
- [docs/RELAY-EXPLAINER.md](docs/RELAY-EXPLAINER.md): Mass-scale fan-out architecture via relays and edge CDNs.

---

## 📜 License

[MIT](LICENSE)
