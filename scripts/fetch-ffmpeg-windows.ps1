param(
    [switch]$Force
)

$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$BinDir = Join-Path $RepoRoot 'src-tauri\bin'
$FfmpegDest = Join-Path $BinDir 'ffmpeg.exe'
$FfprobeDest = Join-Path $BinDir 'ffprobe.exe'
$YtDlpDest = Join-Path $BinDir 'yt-dlp.exe'
$FfmpegMirrors = @(
    'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip',
    'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip'
)
$YtDlpUrl = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe'

if (-not (Test-Path $BinDir)) {
    New-Item -ItemType Directory -Path $BinDir -Force | Out-Null
}

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Invoke-DownloadWithRetry {
    param(
        [Parameter(Mandatory = $true)][string]$Uri,
        [Parameter(Mandatory = $true)][string]$OutFile,
        [int]$MaxAttempts = 3
    )

    for ($attempt = 1; $attempt -le $MaxAttempts; $attempt++) {
        try {
            Write-Host "Downloading (attempt $attempt/$MaxAttempts): $Uri"
            Invoke-WebRequest -Uri $Uri -OutFile $OutFile -UseBasicParsing -TimeoutSec 120
            if ((Test-Path $OutFile) -and (Get-Item $OutFile).Length -gt 0) {
                return
            }
            throw "Downloaded file is missing or empty: $OutFile"
        }
        catch {
            if (Test-Path $OutFile) {
                Remove-Item $OutFile -Force -ErrorAction SilentlyContinue
            }
            if ($attempt -ge $MaxAttempts) {
                throw
            }
            $delaySec = $attempt * 5
            Write-Warning "Download attempt $attempt failed ($($_.Exception.Message)). Retrying in ${delaySec}s..."
            Start-Sleep -Seconds $delaySec
        }
    }
}

if ($Force -or -not ((Test-Path $FfmpegDest) -and (Test-Path $FfprobeDest))) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $TempZip = Join-Path ([System.IO.Path]::GetTempPath()) ("ffmpeg-win64-" + [Guid]::NewGuid().ToString('N') + ".zip")

    try {
        $downloaded = $false
        $lastError = $null
        foreach ($mirrorUrl in $FfmpegMirrors) {
            try {
                Invoke-DownloadWithRetry -Uri $mirrorUrl -OutFile $TempZip
                $downloaded = $true
                break
            }
            catch {
                $lastError = $_
                Write-Warning "Mirror failed ($mirrorUrl): $($_.Exception.Message)"
            }
        }
        if (-not $downloaded) {
            throw "All FFmpeg download mirrors failed. Last error: $($lastError.Exception.Message)"
        }

        Write-Host "Extracting ONLY ffmpeg.exe and ffprobe.exe into $BinDir ..."
        $Archive = [System.IO.Compression.ZipFile]::OpenRead($TempZip)
        try {
            $Targets = @('ffmpeg.exe', 'ffprobe.exe')
            $Found = @{}

            foreach ($Entry in $Archive.Entries) {
                if ([string]::IsNullOrEmpty($Entry.Name)) {
                    continue
                }
                if ($Targets -contains $Entry.Name) {
                    $DestPath = Join-Path $BinDir $Entry.Name
                    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($Entry, $DestPath, $true)
                    $Found[$Entry.Name] = $DestPath
                    Write-Host "Extracted $($Entry.FullName) -> $DestPath"
                }
            }

            foreach ($Target in $Targets) {
                if (-not $Found.ContainsKey($Target)) {
                    throw "Archive did not contain expected binary: $Target"
                }
            }
        }
        finally {
            $Archive.Dispose()
        }

        if ((Get-Item $FfmpegDest).Length -le 0 -or (Get-Item $FfprobeDest).Length -le 0) {
            throw "Extracted FFmpeg binaries are empty."
        }

        $VersionLine = & $FfmpegDest -version | Select-Object -First 1
        Write-Host "Verified FFmpeg: $VersionLine"
    }
    finally {
        if (Test-Path $TempZip) {
            Remove-Item $TempZip -Force -ErrorAction SilentlyContinue
        }
    }
} else {
    Write-Host "ffmpeg.exe and ffprobe.exe already present in $BinDir (pass -Force to re-download)."
}

if ($Force -or -not (Test-Path $YtDlpDest)) {
    Write-Host "Downloading static Windows yt-dlp.exe from $YtDlpUrl ..."
    Invoke-DownloadWithRetry -Uri $YtDlpUrl -OutFile $YtDlpDest
    if (-not (Test-Path $YtDlpDest) -or (Get-Item $YtDlpDest).Length -le 0) {
        throw "Downloaded yt-dlp.exe is missing or empty."
    }
    $YtDlpVersion = & $YtDlpDest --version
    Write-Host "Verified yt-dlp: $YtDlpVersion"
} else {
    Write-Host "yt-dlp.exe already present in $BinDir (pass -Force to re-download)."
}
