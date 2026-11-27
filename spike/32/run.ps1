param([string]$Only = "")
$W = "$env:TEMP\t3spike"
Push-Location "$W\npmfixture"; if (-not (Test-Path package-lock.json)) { npm install --package-lock-only --no-audit --no-fund 2>&1 | Out-Host }; Pop-Location
$app = "$W\Programs\T3 Code (Beta)"
$env:ELECTRON_RUN_AS_NODE = "1"
$env:SPIKE_CHS = "$W\home\.t3\tools\chrome-headless-shell\win64\158.0.8127.88\chrome-headless-shell.exe"
$env:SPIKE_NPM_FIXTURE = "$W\npmfixture"
& "$app\electron.exe" "$app\resources\server.asar\apps\server\dist\probe.mjs" "$W\work" $Only 2>&1 | Out-Host
"exit $LASTEXITCODE"
