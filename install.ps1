$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Test-FfmpegSrt([string]$Executable) {
    if (!$Executable -or !(Test-Path -LiteralPath $Executable -PathType Leaf)) { return $false }
    try {
        $protocols = & $Executable -hide_banner -protocols 2>$null
        if ($LASTEXITCODE -ne 0) { return $false }
        $inputProtocols = (($protocols -join "`n") -split '(?m)^Output:\s*$', 2)[0]
        return ($inputProtocols -match '(?m)^Input:\s*$' -and $inputProtocols -match '(?m)^\s+srt\s*$')
    } catch {
        return $false
    }
}

function Find-WinGetFfmpeg {
    foreach ($root in @($env:LOCALAPPDATA, $env:ProgramFiles, $env:ProgramW6432)) {
        if (!$root) { continue }
        $store = Join-Path $root 'Microsoft\WinGet'
        $link = Join-Path $store 'Links\ffmpeg.exe'
        if (Test-FfmpegSrt $link) { return $link }
        $packages = Join-Path $store 'Packages\Gyan.FFmpeg_*\ffmpeg-*-full_build\bin\ffmpeg.exe'
        foreach ($candidate in (Get-Item -Path $packages -ErrorAction SilentlyContinue)) {
            if (Test-FfmpegSrt $candidate.FullName) { return $candidate.FullName }
        }
    }
}

function Add-BuncasterToPath([string]$Directory) {
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $entries = $userPath -split ';' | ForEach-Object {
        [Environment]::ExpandEnvironmentVariables($_.Trim().Trim('"')).TrimEnd('\')
    }
    if ($entries -notcontains $Directory.TrimEnd('\')) {
        $updatedPath = (@($userPath, $Directory) | Where-Object { $_ }) -join ';'
        [Environment]::SetEnvironmentVariable('Path', $updatedPath, 'User')
    }
    if (($env:Path -split ';') -notcontains $Directory) {
        $env:Path += ";$Directory"
    }
}

$architecture = $env:PROCESSOR_ARCHITEW6432
if (!$architecture) { $architecture = $env:PROCESSOR_ARCHITECTURE }
$platform = switch ($architecture) {
    'ARM64' { 'windows-arm64' }
    'AMD64' { 'windows-x64' }
    default { throw "Arquitectura de Windows no compatible: $architecture" }
}

$installDir = Join-Path $HOME '.bunradio'
if ($env:BUNRADIO_DIR) { $installDir = $env:BUNRADIO_DIR }
$installDir = [IO.Path]::GetFullPath($installDir)
$ffmpegDir = Join-Path $installDir 'ffmpeg-bin'
$localFfmpeg = Join-Path $ffmpegDir 'ffmpeg.exe'
$pathFfmpeg = Get-Command ffmpeg.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$ffmpegSource = $null

if (!(Test-FfmpegSrt $localFfmpeg) -and !(Test-FfmpegSrt $pathFfmpeg.Source)) {
    $ffmpegSource = Find-WinGetFfmpeg
    if (!$ffmpegSource) {
        if (!(Get-Command winget.exe -CommandType Application -ErrorAction SilentlyContinue)) {
            throw 'Se requiere WinGet (App Installer de Windows) para instalar FFmpeg.'
        }
        Write-Host 'Instalando FFmpeg con entrada SRT en Windows...'
        & winget.exe install --exact --id Gyan.FFmpeg --source winget --scope user `
            --accept-source-agreements --accept-package-agreements
        if ($LASTEXITCODE -ne 0) { throw 'WinGet no pudo instalar FFmpeg.' }
        $ffmpegSource = Find-WinGetFfmpeg
        if (!$ffmpegSource) { throw 'No se encontró un FFmpeg con entrada SRT después de instalarlo.' }
    }
}

$latest = Invoke-WebRequest -UseBasicParsing -Method Head -Uri 'https://github.com/srsergi0/Buncaster/releases/latest' -TimeoutSec 15
$latestUri = $latest.BaseResponse.ResponseUri
if (!$latestUri) { $latestUri = $latest.BaseResponse.RequestMessage.RequestUri }
$version = $latestUri.Segments[-1]
if ($version -notmatch '^v\d+\.\d+\.\d+$') { throw 'No se pudo determinar la última versión estable de Buncaster.' }
$releaseUrl = "https://github.com/srsergi0/Buncaster/releases/download/$version"
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar)
$staging = Join-Path $tempRoot ('bunradio-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $staging
try {
    $binary = Join-Path $staging 'bunradio.exe'
    $archive = Join-Path $staging 'public.tar.gz'
    Write-Host "Descargando BunRadio para $platform..."
    Invoke-WebRequest -UseBasicParsing "$releaseUrl/bunradio-$platform.exe" -OutFile $binary
    Invoke-WebRequest -UseBasicParsing "$releaseUrl/bunradio-public.tar.gz" -OutFile $archive
    & tar.exe -xzf $archive -C $staging
    if ($LASTEXITCODE -ne 0 -or (Get-Item -LiteralPath $binary).Length -eq 0) {
        throw 'No se pudieron preparar los archivos de BunRadio.'
    }
    $publicDir = Join-Path $installDir 'public'
    $assets = 'index.html', 'app.js', 'moq-player.js', 'moq-demo.html'
    foreach ($asset in $assets) {
        $file = Join-Path $staging "public\$asset"
        if ((Get-Item -LiteralPath $file).Length -eq 0) { throw "Archivo web vacío: $asset" }
    }
    $null = New-Item -ItemType Directory -Path $publicDir -Force
    if ($ffmpegSource) {
        $null = New-Item -ItemType Directory -Path $ffmpegDir -Force
        Copy-Item -LiteralPath $ffmpegSource -Destination $localFfmpeg -Force
    }
    foreach ($asset in $assets) {
        Copy-Item -LiteralPath (Join-Path $staging "public\$asset") -Destination $publicDir -Force
    }
    $command = Join-Path $installDir 'buncaster.exe'
    Copy-Item -LiteralPath $binary -Destination $command -Force
    [IO.File]::WriteAllLines((Join-Path $installDir '.buncaster-release'), @($version, $platform))
    Add-BuncasterToPath $installDir
    Write-Host 'Instalado en Windows. Abre una terminal nueva y ejecuta: buncaster'
    Write-Host 'Dashboard: http://127.0.0.1:8080/'
} finally {
    if ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($staging)) -eq $tempRoot) {
        Remove-Item -LiteralPath $staging -Recurse -Force
    }
}
