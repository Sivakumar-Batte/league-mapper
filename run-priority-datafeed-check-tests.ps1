# Runs priority-datafeed-check-tests.html in headless Microsoft Edge and prints the results.
# Same pattern as run-datafeed-check-tests.ps1 (RESULTS_JSON extraction). Read-only: writes no project file.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$here  = Split-Path -Parent $MyInvocation.MyCommand.Path
$test  = Join-Path $here 'priority-datafeed-check-tests.html'
$edgeCandidates = @(
  (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
  (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'),
  (Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\Application\msedge.exe')
) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
$edge = $edgeCandidates | Select-Object -First 1
if (-not $edge) {
  [Console]::Error.WriteLine('Microsoft Edge executable not found in Program Files (x86), Program Files, or LOCALAPPDATA.')
  exit 2
}
$url   = ([System.Uri]$test).AbsoluteUri
$prof  = Join-Path $env:TEMP ('priority-datafeed-check-edge-' + [guid]::NewGuid())
$args  = @('--headless=new','--disable-gpu','--no-first-run','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--allow-file-access-from-files',
           "--user-data-dir=$prof",'--virtual-time-budget=120000','--dump-dom',$url)
$ErrorActionPreference = 'Continue'
$dom = (& $edge @args 2>&1 | Where-Object { $_ -is [string] }) -join "`n"
Remove-Item -Recurse -Force $prof -ErrorAction SilentlyContinue
$m = [regex]::Match($dom, 'RESULTS_JSON:(\{"pass".*?\})</pre>', 'Singleline')
if (-not $m.Success) {
  $sm = [regex]::Match($dom, '<div id="summary"[^>]*>(.*?)</div>', 'Singleline')
  Write-Output ('NO RESULTS FOUND. SUMMARY=' + $sm.Groups[1].Value)
  Write-Output 'DOM tail:'
  Write-Output ($dom.Substring([Math]::Max(0, $dom.Length - 3000)))
  exit 2
}
$json = [System.Net.WebUtility]::HtmlDecode($m.Groups[1].Value) | ConvertFrom-Json
Write-Output ("PASS={0} FAIL={1} NOT_RUN={2}" -f $json.pass, $json.fail, $json.skipped)
foreach ($r in $json.results) {
  $tag = if ($r.pass) { 'PASS' } else { 'FAIL' }
  $line = "[$tag] $($r.group) :: $($r.name)"
  if (-not $r.pass -and $r.detail) { $line += "`n       -> " + $r.detail }
  Write-Output $line
}
if ($json.fail -gt 0) { exit 1 }
