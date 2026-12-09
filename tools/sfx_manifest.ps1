# Scans public\assets\sfx for .ogg/.wav/.mp3 and writes manifest.json (name_1.ogg, name_2.ogg -> "name").
$dir = Join-Path (Split-Path -Parent $PSScriptRoot) 'public\assets\sfx'
if (-not (Test-Path $dir)) { exit 0 }
$map = [ordered]@{}
Get-ChildItem $dir -File | Where-Object { $_.Extension -in '.ogg', '.wav', '.mp3' } | Sort-Object Name | ForEach-Object {
  $key = $_.BaseName -replace '_\d+$', ''
  if (-not $map.Contains($key)) { $map[$key] = @() }
  $map[$key] += $_.Name
}
$map | ConvertTo-Json -Depth 3 | Set-Content -Encoding UTF8 (Join-Path $dir 'manifest.json')
Write-Host "Sound manifest: $($map.Count) sounds"
