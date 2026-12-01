#!/bin/bash
# =============================================================
# BunRadio - Instalador rapido
# =============================================================
# Uso: curl -fsSL https://raw.githubusercontent.com/srsergi0/Buncaster/main/install.sh | bash
# O:   bash install.sh
# Soporta: Linux, macOS, Windows (WSL/Git Bash), Termux (Android)
# =============================================================

set -e

REPO="srsergi0/Buncaster"
INSTALL_DIR="${BUNRADIO_DIR:-$HOME/.bunradio}"
COMMAND_NAME=buncaster

case "${WSL_INTEROP:+WSL}:$(uname -s):$(uname -r)" in
    WSL:*|*:MINGW*:*|*:MSYS*:*|*:CYGWIN*:*|*:Linux:*[Mm]icrosoft*|*:Linux:*WSL*)
        if ! command -v powershell.exe >/dev/null 2>&1; then
            echo 'Abre PowerShell en Windows y ejecuta el comando de instalación del README.' >&2
            exit 1
        fi
        echo 'Instalando BunRadio de forma nativa en Windows...'
        powershell.exe -NoProfile -Command '& ([scriptblock]::Create((Invoke-RestMethod "https://raw.githubusercontent.com/srsergi0/Buncaster/main/install.ps1")))'
        exit $?
        ;;
esac

# Colores ANSI
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m'

echo ""
printf "${CYAN}  ============================================${NC}\n"
printf "${CYAN}         B U N R A D I O   I N S T A L L     ${NC}\n"
printf "${CYAN}  ============================================${NC}\n"
echo ""

ffmpeg_has_srt() {
    "$1" -hide_banner -protocols 2>/dev/null | awk '
        /^Input:/ { input = 1 }
        /^Output:/ { input = 0 }
        input && $1 == "srt" { found = 1 }
        END { exit !found }
    '
}

configure_path() {
    local install_path shell_rc path_line
    install_path=$(cd "$INSTALL_DIR" && pwd -P)
    case ":$PATH:" in *":$install_path:"*) return 0 ;; esac
    case "${SHELL##*/}" in
        fish) fish -c 'fish_add_path --universal -- $argv[1]' "$install_path"; return ;;
        zsh) shell_rc="$HOME/.zshrc" ;;
        *) shell_rc="$HOME/.bashrc" ;;
    esac
    path_line=$(printf 'export PATH=%q:$PATH' "$install_path")
    if ! grep -Fxq -- "$path_line" "$shell_rc" 2>/dev/null; then
        printf '\n%s\n' "$path_line" >> "$shell_rc"
    fi
    printf 'Para actualizar el PATH de esta sesión: source %q\n' "$shell_rc"
}

latest_release() {
    local tag url
    if command -v curl >/dev/null 2>&1; then
        url=$(curl -fsSLI --max-time 15 -o /dev/null -w '%{url_effective}' "https://github.com/$REPO/releases/latest") || return 1
        tag=${url##*/}
    else
        tag=$(wget -qO- "https://api.github.com/repos/$REPO/releases/latest" | sed -n 's/.*"tag_name": "\([^"]*\)".*/\1/p')
    fi
    if [[ ! "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
        echo 'No se pudo determinar la última versión estable de Buncaster.' >&2
        return 1
    fi
    printf '%s\n' "$tag"
}

# Detectar Termux
IS_TERMUX=false
if [ -d "/data/data/com.termux" ] || [ "$TERMUX_VERSION" ]; then
    IS_TERMUX=true
fi

# En Termux, instalar desde codigo fuente con Bun
if [ "$IS_TERMUX" = true ]; then
    printf "  ${YELLOW}[TERMUX] Instalando desde codigo fuente...${NC}\n"
    echo ""

    # Dependencias basicas
    for p in git curl dpkg binutils; do
        if ! command -v "$p" &>/dev/null; then
            pkg install "$p" -y
        fi
    done
    if ! ffmpeg_has_srt ffmpeg; then
        if command -v ffmpeg >/dev/null 2>&1; then
            pkg reinstall ffmpeg -y
        else
            pkg install ffmpeg -y
        fi
        if ! ffmpeg_has_srt ffmpeg; then
            echo 'El paquete de Termux no ofrece FFmpeg con entrada SRT.' >&2
            exit 1
        fi
    fi
    printf "  ${GREEN}[OK] dependencias del sistema disponibles${NC}\n"

    # Limpiar instalacion vieja de bun.sh que ensucia el PATH
    rm -f "$HOME/.bun/bin/bun" "$HOME/.bun/bin/bunx" 2>/dev/null

    # Detectar arquitectura
    ARCH=$(uname -m)
    case "$ARCH" in
        aarch64)  BUN_ARCH="aarch64" ;;
        x86_64)   BUN_ARCH="x86_64"   ;;
        *) printf "  ${RED}[ERROR] Arquitectura no soportada: %s${NC}\n" "$ARCH"; exit 1 ;;
    esac

    BUN_REAL="$PREFIX/lib/bun-termux/bun"
    SHIM="$PREFIX/lib/bun-termux/libbun-android-fix.so"

    # FORZAR reinstalacion limpia — instalaciones previas pueden tener permisos rotos
    printf "  ${BOLD}Instalando Bun (build Termux parcheado)...${NC}\n"
    dpkg --remove bun 2>/dev/null || true
    rm -rf "$PREFIX/lib/bun-termux" 2>/dev/null

    BUN_DEB_URL="https://github.com/bd-loser/bun-termux/releases/latest/download/bun_1.3.14-patched_${BUN_ARCH}.deb"
    DEB_FILE="${TMPDIR:-$PREFIX/tmp}/bun-termux.deb"

    printf "    Descargando %s...${NC}\n" "$BUN_ARCH"
    if ! curl -fsSL "$BUN_DEB_URL" -o "$DEB_FILE"; then
        printf "  ${RED}[ERROR] No se pudo descargar el .deb${NC}\n"
        echo "  URL: $BUN_DEB_URL"
        exit 1
    fi

    # dpkg -i instala el launcher (con LD_PRELOAD), el binario y el shim
    if dpkg -i "$DEB_FILE" 2>&1 | tail -n 5; then
        printf "  ${GREEN}[OK] .deb instalado via dpkg${NC}\n"
    else
        printf "  ${YELLOW}[WARN] dpkg -i fallo, intentando extraccion manual...${NC}\n"
        EXTRACT_DIR="${TMPDIR:-$PREFIX/tmp}/bun-extract"
        rm -rf "$EXTRACT_DIR"
        mkdir -p "$EXTRACT_DIR"
        dpkg-deb -x "$DEB_FILE" "$EXTRACT_DIR"
        mkdir -p "$PREFIX/lib/bun-termux" "$PREFIX/bin"
        cp "$EXTRACT_DIR/data/data/com.termux/files/usr/lib/bun-termux/bun" "$BUN_REAL"
        cp "$EXTRACT_DIR/data/data/com.termux/files/usr/lib/bun-termux/libbun-android-fix.so" "$SHIM" 2>/dev/null || true
        cp "$EXTRACT_DIR/data/data/com.termux/files/usr/bin/bun" "$PREFIX/bin/bun"
        cp "$EXTRACT_DIR/data/data/com.termux/files/usr/bin/bunx" "$PREFIX/bin/bunx" 2>/dev/null || true
        cp "$EXTRACT_DIR/data/data/com.termux/files/usr/bin/bun-fix-network" "$PREFIX/bin/bun-fix-network" 2>/dev/null || true
        rm -rf "$EXTRACT_DIR"
    fi

    rm -f "$DEB_FILE"
    hash -r

    # PERMISOS — sin 2>/dev/null para ver errores reales
    chmod 755 "$BUN_REAL" || { printf "  ${RED}[ERROR] chmod 755 fallo en %s${NC}\n" "$BUN_REAL"; exit 1; }
    chmod 644 "$SHIM" 2>/dev/null || true
    chmod 755 "$PREFIX/bin/bun" "$PREFIX/bin/bunx" 2>/dev/null || true

    # Verificar que el binario sea ejecutable
    if [ ! -x "$BUN_REAL" ]; then
        printf "  ${RED}[ERROR] El binario no es ejecutable: %s${NC}\n" "$BUN_REAL"
        echo "  Intenta manualmente: chmod 755 $BUN_REAL"
        exit 1
    fi
    printf "  ${GREEN}[OK] permisos del binario verificados${NC}\n"

    # Fix de red (DNS) si esta disponible
    if command -v bun-fix-network &>/dev/null; then
        printf "  ${BOLD}Aplicando fix de red (DNS)...${NC}\n"
        bun-fix-network >/dev/null 2>&1 || true
    fi

    # Verificar que bun funcione
    BUN_BIN=$(command -v bun 2>/dev/null)
    if [ -z "$BUN_BIN" ] || ! "$BUN_BIN" --version &>/dev/null 2>&1; then
        printf "  ${RED}[ERROR] No se pudo instalar Bun.${NC}\n"
        echo "  Intenta manualmente:"
        echo "    curl -fsSL $BUN_DEB_URL -o \$TMPDIR/bun.deb"
        echo "    dpkg -i \$TMPDIR/bun.deb"
        echo "    chmod 755 $BUN_REAL"
        exit 1
    fi

    BUN_VER=$("$BUN_BIN" --version 2>/dev/null | head -n1)
    printf "  ${GREEN}[OK] Bun disponible: %s (%s)${NC}\n" "$BUN_VER" "$BUN_BIN"

    RELEASE=$(latest_release)
    mkdir -p "$INSTALL_DIR" "$HOME/bunradio"
    INSTALL_DIR=$(cd "$INSTALL_DIR" && pwd -P)
    REPO_DIR="$INSTALL_DIR/termux-source-$RELEASE"
    if [[ ! -f "$REPO_DIR/src/cli.ts" ]]; then
        source_stage=$(mktemp -d "$INSTALL_DIR/.termux-source-XXXXXX")
        trap 'rm -rf -- "$source_stage"' EXIT
        git clone --depth 1 --branch "$RELEASE" "https://github.com/${REPO}.git" "$source_stage"
        (cd "$source_stage" && "$BUN_BIN" install --frozen-lockfile)
        mv "$source_stage" "$REPO_DIR"
    fi

    # Crear script launcher — invoca el binario DIRECTO con shim + MEMTAG_OPTIONS
    # (no pasa por $PREFIX/bin/bun launcher, elimina capa de indireccion)
    mkdir -p "$INSTALL_DIR"
    printf '#!/data/data/com.termux/files/usr/bin/bash\n' > "$INSTALL_DIR/$COMMAND_NAME"
    printf 'export MEMTAG_OPTIONS=off\n' >> "$INSTALL_DIR/$COMMAND_NAME"
    printf 'SHIM_LIB="%s"\n' "$SHIM" >> "$INSTALL_DIR/$COMMAND_NAME"
    printf 'if [ -f "$SHIM_LIB" ]; then\n' >> "$INSTALL_DIR/$COMMAND_NAME"
    printf '  if [ -z "${LD_PRELOAD:-}" ]; then\n' >> "$INSTALL_DIR/$COMMAND_NAME"
    printf '    export LD_PRELOAD="$SHIM_LIB"\n' >> "$INSTALL_DIR/$COMMAND_NAME"
    printf '  else\n' >> "$INSTALL_DIR/$COMMAND_NAME"
    printf '    case ":$LD_PRELOAD:" in\n' >> "$INSTALL_DIR/$COMMAND_NAME"
    printf '      *":$SHIM_LIB:"*) ;;\n' >> "$INSTALL_DIR/$COMMAND_NAME"
    printf '      *) export LD_PRELOAD="$SHIM_LIB:$LD_PRELOAD" ;;\n' >> "$INSTALL_DIR/$COMMAND_NAME"
    printf '    esac\n' >> "$INSTALL_DIR/$COMMAND_NAME"
    printf '  fi\n' >> "$INSTALL_DIR/$COMMAND_NAME"
    printf 'fi\n' >> "$INSTALL_DIR/$COMMAND_NAME"
    printf 'export BUNCASTER_INSTALL_ROOT=%q\n' "$INSTALL_DIR" >> "$INSTALL_DIR/$COMMAND_NAME"
    printf 'cd "$HOME/bunradio" && exec %q %q "$@"\n' "$BUN_REAL" "$REPO_DIR/src/cli.ts" >> "$INSTALL_DIR/$COMMAND_NAME"
    chmod 755 "$INSTALL_DIR/$COMMAND_NAME"
    printf '%s\ntermux\n' "$RELEASE" > "$INSTALL_DIR/.buncaster-release"

    configure_path

    printf "  ${GREEN}[OK] Instalado en ${REPO_DIR}${NC}\n"

    echo ""
    printf "${GREEN}  ============================================${NC}\n"
    printf "${GREEN}        INSTALADO CORRECTAMENTE (TERMUX)     ${NC}\n"
    printf "${GREEN}  ============================================${NC}\n"
    echo ""
    echo "  Ejecuta tu radio con:"
    echo ""
    printf "    ${CYAN}source ~/.bashrc${NC}\n"
    printf "    ${CYAN}buncaster${NC}\n"
    echo ""
    echo "  Para crear tu radio:"
    echo ""
    printf "    ${CYAN}mkdir -p ~/musica${NC}\n"
    printf "    ${CYAN}cp *.mp3 ~/musica/${NC}\n"
    printf "    ${CYAN}buncaster${NC}\n"
    echo ""
    echo "  Links:"
    echo "    Stream:  http://localhost:8080/opus"
    echo "    OBS:     usa la URL SRT que muestra buncaster"
    echo ""
    exit 0
fi

# =============================================================
# Linux, macOS, Windows (WSL/Git Bash)
# =============================================================

detect_platform() {
    local os arch
    os=$(uname -s | tr '[:upper:]' '[:lower:]')
    arch=$(uname -m)
    case "$os:$arch" in
        linux:x86_64) echo linux-x64 ;;
        linux:aarch64|linux:arm64) echo linux-arm64 ;;
        darwin:x86_64) echo macos-x64 ;;
        darwin:arm64) echo macos-arm64 ;;
        *) printf 'Plataforma no compatible: %s (%s)\n' "$os" "$arch" >&2; return 1 ;;
    esac
}

download() {
    if command -v curl >/dev/null 2>&1; then
        curl -fsSL "$1" -o "$2"
    else
        wget -q "$1" -O "$2"
    fi
}

install_linux_ffmpeg() {
    local -a elevate=()
    if [[ $(id -u) != 0 ]]; then
        if ! command -v sudo >/dev/null 2>&1; then
            echo 'Se requiere sudo para instalar FFmpeg con el gestor de paquetes.' >&2
            return 1
        fi
        elevate=(sudo)
    fi
    if command -v apt-get >/dev/null 2>&1; then
        "${elevate[@]}" apt-get install -y ffmpeg || {
            "${elevate[@]}" apt-get update && "${elevate[@]}" apt-get install -y ffmpeg
        }
    elif command -v dnf >/dev/null 2>&1; then
        "${elevate[@]}" dnf install -y ffmpeg-free
    elif command -v pacman >/dev/null 2>&1; then
        "${elevate[@]}" pacman -S --needed --noconfirm ffmpeg
    elif command -v zypper >/dev/null 2>&1; then
        "${elevate[@]}" zypper --non-interactive install ffmpeg
    elif command -v apk >/dev/null 2>&1; then
        "${elevate[@]}" apk add ffmpeg
    else
        echo 'No se encontró un gestor de paquetes Linux compatible para instalar FFmpeg.' >&2
        return 1
    fi
}

prepare_ffmpeg() {
    local brew candidate
    if ffmpeg_has_srt "$FFMPEG_DIR/$FFMPEG_NAME" || ffmpeg_has_srt ffmpeg; then
        return 0
    fi
    echo 'Instalando FFmpeg con entrada SRT...'
    case "$PLATFORM" in
        macos-*)
            brew=$(command -v brew || true)
            if [[ -z "$brew" ]]; then
                for candidate in /opt/homebrew/bin/brew /usr/local/bin/brew; do
                    if [[ -x "$candidate" ]]; then brew=$candidate; break; fi
                done
            fi
            if [[ -z "$brew" ]]; then
                echo 'Instala Homebrew desde https://brew.sh y vuelve a ejecutar el instalador.' >&2
                return 1
            fi
            "$brew" install ffmpeg-full || return 1
            candidate=$("$brew" --prefix ffmpeg-full)/bin/ffmpeg
            ;;
        linux-*)
            install_linux_ffmpeg </dev/null || return 1
            hash -r
            if ffmpeg_has_srt ffmpeg; then return 0; fi
            candidate=/usr/bin/ffmpeg
            ;;
    esac

    if ! ffmpeg_has_srt "$candidate"; then
        echo 'El FFmpeg instalado no admite SRT como protocolo de entrada.' >&2
        return 1
    fi
    "${SUDO[@]}" mkdir -p "$FFMPEG_DIR" || return 1
    "${SUDO[@]}" ln -sfn "$candidate" "$FFMPEG_DIR/$FFMPEG_NAME"
}

if ! command -v curl >/dev/null 2>&1 && ! command -v wget >/dev/null 2>&1; then
    echo "Se requiere curl o wget." >&2
    exit 1
fi

PLATFORM=$(detect_platform)
if [[ "$PLATFORM" == linux-* ]] && compgen -G '/lib/ld-musl-*.so.1' >/dev/null; then
    PLATFORM+=-musl
fi
BINARY_NAME="bunradio-$PLATFORM"
FFMPEG_NAME=ffmpeg
FFMPEG_DIR="$INSTALL_DIR/ffmpeg-bin"

RELEASE=$(latest_release)
RELEASE_URL="https://github.com/$REPO/releases/download/$RELEASE"
STAGING_DIR=$(mktemp -d)
trap 'rm -rf -- "$STAGING_DIR"' EXIT
printf 'Descargando %s y los archivos del panel web...\n' "$BINARY_NAME"
if ! download "$RELEASE_URL/$BINARY_NAME" "$STAGING_DIR/$COMMAND_NAME" ||
   ! download "$RELEASE_URL/bunradio-public.tar.gz" "$STAGING_DIR/public.tar.gz"; then
    printf 'No se pudo descargar la versión para %s. Consulta https://github.com/%s/releases\n' "$PLATFORM" "$REPO" >&2
    exit 1
fi

test -s "$STAGING_DIR/$COMMAND_NAME"
tar -xzf "$STAGING_DIR/public.tar.gz" -C "$STAGING_DIR"
for asset in index.html app.js moq-player.js moq-demo.html; do
    test -s "$STAGING_DIR/public/$asset"
done

SUDO=()
if [[ "$INSTALL_DIR" == /usr/* || "$INSTALL_DIR" == /opt/* ]] && [ "$(id -u)" -ne 0 ]; then
    SUDO=(sudo)
fi
"${SUDO[@]}" mkdir -p "$INSTALL_DIR/public"
if ! prepare_ffmpeg; then
    echo 'No se pudo preparar FFmpeg con SRT. La instalación de BunRadio no se completó.' >&2
    exit 1
fi
"${SUDO[@]}" install -m 644 "$STAGING_DIR"/public/* "$INSTALL_DIR/public/"
"${SUDO[@]}" install -m 755 "$STAGING_DIR/$COMMAND_NAME" "$INSTALL_DIR/$COMMAND_NAME"
printf '%s\n%s\n' "$RELEASE" "$PLATFORM" > "$STAGING_DIR/.buncaster-release"
"${SUDO[@]}" install -m 644 "$STAGING_DIR/.buncaster-release" "$INSTALL_DIR/.buncaster-release"

configure_path

printf 'Instalado. Abre una terminal nueva y ejecuta: buncaster\n'
printf 'Dashboard: http://127.0.0.1:8080/\n'
