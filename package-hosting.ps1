$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'dist'
$destination = Join-Path $PSScriptRoot 'planner-hosting-upload.zip'

if (-not (Test-Path -LiteralPath $source -PathType Container)) {
  throw 'پوشه dist پیدا نشد. ابتدا npm run build را اجرا کن.'
}
if (-not (Test-Path -LiteralPath (Join-Path $source 'private-data\.htaccess') -PathType Leaf)) {
  throw 'فایل امنیتی dist/private-data/.htaccess پیدا نشد؛ بسته ساخته نشد.'
}

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path -LiteralPath $destination) { Remove-Item -LiteralPath $destination -Force }
$base = (Resolve-Path -LiteralPath $source).Path.TrimEnd('\')
$archive = [System.IO.Compression.ZipFile]::Open($destination, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  Get-ChildItem -LiteralPath $base -Recurse -File -Force | ForEach-Object {
    $relative = $_.FullName.Substring($base.Length + 1).Replace('\', '/')
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
      $archive,
      $_.FullName,
      $relative,
      [System.IO.Compression.CompressionLevel]::Optimal
    ) | Out-Null
  }
}
finally {
  $archive.Dispose()
}
Write-Host "بسته هاست ساخته شد: $destination" -ForegroundColor Green
Write-Host 'فایل‌های مخفی مانند private-data/.htaccess نیز داخل ZIP قرار گرفته‌اند.' -ForegroundColor Green
