@echo off
setlocal
title print-costing (local) - close this window to stop
set "PC_BAT=%~f0"
set "PC_DIR=%~dp0"
powershell -NoProfile -Command "$c=[IO.File]::ReadAllText($env:PC_BAT); $i=$c.IndexOf('#'+'PS-START'); Invoke-Expression $c.Substring($i)"
set "RC=%ERRORLEVEL%"
if "%RC%"=="0" goto end
if "%RC%"=="2" goto end
echo PowerShell could not start the local server. Trying Node.js...
where node >nul 2>nul && ( node "%PC_DIR%serve.cjs" & goto end )
echo Could not start the local server on this PC.
echo Use the hosted address instead: https://^<user^>.github.io/print-costing/
:end
pause
exit /b

#PS-START
$ErrorActionPreference = 'Stop'
$port = 8765; $base = '/print-costing/'
$root = [IO.Path]::GetFullPath((Join-Path $env:PC_DIR 'print-costing'))
$mime = @{ '.html'='text/html; charset=utf-8'; '.js'='text/javascript'; '.mjs'='text/javascript'; '.css'='text/css';
  '.json'='application/json'; '.webmanifest'='application/manifest+json'; '.wasm'='application/wasm';
  '.png'='image/png'; '.svg'='image/svg+xml'; '.ico'='image/x-icon'; '.txt'='text/plain'; '.gz'='application/octet-stream' }
$l = New-Object System.Net.HttpListener
$l.Prefixes.Add("http://localhost:$port/")
try { $l.Start() } catch { Write-Host "Port $port is already in use. Close the other print-costing window and try again."; exit 2 }
Write-Host "print-costing is running at http://localhost:$port$base  (keep this window open; close it to stop)"
Start-Process "http://localhost:$port$base"
while ($l.IsListening) {
  $ctx = $l.GetContext(); $res = $ctx.Response
  try {
    $p = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath)
    if ($p -eq '/') { $res.Redirect($base) }
    elseif (-not $p.StartsWith($base)) { $res.StatusCode = 404 }
    else {
      $rel = $p.Substring($base.Length); if ($rel -eq '' -or $rel.EndsWith('/')) { $rel += 'index.html' }
      $f = [IO.Path]::GetFullPath((Join-Path $root $rel))
      if (-not $f.StartsWith($root + '\') -or -not (Test-Path -LiteralPath $f -PathType Leaf)) { $res.StatusCode = 404 }
      else {
        $t = $mime[[IO.Path]::GetExtension($f).ToLower()]; if (-not $t) { $t = 'application/octet-stream' }
        $res.ContentType = $t; $res.Headers['Cache-Control'] = 'no-cache'
        $b = [IO.File]::ReadAllBytes($f); $res.ContentLength64 = $b.Length; $res.OutputStream.Write($b, 0, $b.Length)
      }
    }
    Write-Host ('{0:HH:mm:ss} {1} {2}' -f (Get-Date), $res.StatusCode, $p)
  } catch { Write-Host "ERROR $($_.Exception.Message)" } finally { $res.Close() }
}
