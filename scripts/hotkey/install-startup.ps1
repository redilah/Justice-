$ErrorActionPreference = 'Stop'

$hotkeyDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = (Resolve-Path (Join-Path $hotkeyDir '..\..')).Path
$csPath = Join-Path $hotkeyDir 'JusticeKingHotkey.cs'
$exePath = Join-Path $hotkeyDir 'JusticeKingHotkey.exe'

$csc = Get-ChildItem 'C:\Windows\Microsoft.NET\Framework64\v4.*\csc.exe','C:\Windows\Microsoft.NET\Framework\v4.*\csc.exe' -ErrorAction SilentlyContinue |
    Select-Object -First 1 -ExpandProperty FullName

if (-not $csc) {
    throw 'Compiler C# (.NET Framework csc.exe) tidak ditemukan.'
}

# Hentikan instance lama jika sedang berjalan
Get-Process JusticeKingHotkey -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 250

# Compile WinExe tanpa jendela console
& $csc /nologo /optimize+ /target:winexe /out:$exePath /r:System.Windows.Forms.dll $csPath
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $exePath)) {
    throw "Kompilasi JusticeKingHotkey.exe gagal (exit $LASTEXITCODE)."
}

# Pasang shortcut otomatis di Startup folder pengguna
$startupDir = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startupDir 'JusticeKingHotkey.lnk'

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $exePath
$shortcut.WorkingDirectory = $hotkeyDir
$shortcut.Description = 'Justice King Global Hotkey (Ctrl+J)'
$shortcut.WindowStyle = 7
$shortcut.Save()

# Jalankan daemon sekarang di latar belakang
Start-Process -FilePath $exePath -WorkingDirectory $hotkeyDir -WindowStyle Hidden
Start-Sleep -Milliseconds 400

$proc = Get-Process JusticeKingHotkey -ErrorAction SilentlyContinue
if (-not $proc) {
    $logPath = Join-Path $projectRoot 'tmp\hotkey.log'
    $tail = if (Test-Path $logPath) { (Get-Content $logPath -Tail 5) -join "`n" } else { 'Tidak ada log.' }
    throw "JusticeKingHotkey.exe berhenti setelah dijalankan.`n$tail"
}

Write-Output "[OK] Compiled: $exePath"
Write-Output "[OK] Startup : $shortcutPath"
Write-Output "[OK] Running : PID $($proc.Id)"
