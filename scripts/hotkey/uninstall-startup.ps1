$ErrorActionPreference = 'Stop'

Get-Process JusticeKingHotkey -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue

$startupDir = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startupDir 'JusticeKingHotkey.lnk'
if (Test-Path $shortcutPath) {
    Remove-Item $shortcutPath -Force
    Write-Output "[OK] Startup shortcut dihapus: $shortcutPath"
} else {
    Write-Output "[INFO] Startup shortcut tidak ditemukan."
}

Write-Output "[OK] JusticeKingHotkey dihentikan."
