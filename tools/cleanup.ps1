# Moves outdated / backup / temp files into _TRASH\<date-time>\ (keeps folder structure). Never deletes.
$root  = Split-Path -Parent $PSScriptRoot
$stamp = Get-Date -Format 'yyyy-MM-dd_HHmm'
$dest  = Join-Path $root "_TRASH\$stamp"
$skip  = @('_TRASH', 'node_modules', '.git', 'dist')
$patterns = @('*.bak', '*.old', '*.orig', '*.tmp', '*.log', '*~', '*_old.*', '*_old', '*_backup*', '*-backup*', '*.backup',
              '* - Copy*', '*copy (*', '*.blend1', '*.blend2', '*.crdownload', 'Thumbs.db', '*_v[0-9]*_old*', 'rejected_*')
$moved = 0

function Move-ToTrash([System.IO.FileSystemInfo]$item) {
  $rel = $item.FullName.Substring($root.Length).TrimStart('\')
  $target = Join-Path $dest $rel
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
  Move-Item -LiteralPath $item.FullName -Destination $target -Force
  Write-Host "  trashed  $rel"
  $script:moved++
}

$files = Get-ChildItem -Path $root -Recurse -File -Force | Where-Object {
  $parts = $_.FullName.Substring($root.Length).TrimStart('\').Split('\')
  -not ($parts | Where-Object { $skip -contains $_ })
}
foreach ($f in $files) { foreach ($p in $patterns) { if ($f.Name -like $p) { Move-ToTrash $f; break } } }

# Extra files/folders listed in trash_list.txt (one relative path or wildcard per line, # = comment)
$list = Join-Path $root 'trash_list.txt'
if (Test-Path $list) {
  $keep = @()
  foreach ($line in Get-Content $list) {
    $t = $line.Trim()
    if ($t -eq '' -or $t.StartsWith('#')) { $keep += $line; continue }
    $hits = Get-ChildItem -Path (Join-Path $root $t) -Force -ErrorAction SilentlyContinue
    if (-not $hits) { Write-Host "  not found $t" }
    foreach ($h in $hits) { Move-ToTrash $h }
  }
  Set-Content -Path $list -Value $keep
}

# Old dist builds left beside the live one (dist_*, build_*)
Get-ChildItem -Path $root -Directory -Force | Where-Object { $_.Name -like 'dist_*' -or $_.Name -like 'build_*' } | ForEach-Object { Move-ToTrash $_ }

if ($moved -eq 0) { Write-Host 'Nothing to clean.'; if (Test-Path $dest) { Remove-Item $dest -Recurse -Force } }
else { Write-Host "Moved $moved item(s) to _TRASH\$stamp" }
