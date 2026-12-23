# Checks the page and archives this version. Claude then updates the artifact from web\ and attaches the zip to the GitHub release.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$version = [regex]::Match((Get-Content web\app.js -Raw), "VERSION = '([\d.]+)'").Groups[1].Value
if (-not $version) { throw 'No VERSION in web\app.js.' }
if ((Get-Content .claude-plugin\plugin.json -Raw | ConvertFrom-Json).version -ne $version) { throw "plugin.json must say $version too: installed copies only update when it changes." }
$zip = "Versions\Archive\Jobler-$version.zip"
if (Test-Path $zip) { throw "$version is already archived. Raise VERSION first." }
foreach ($f in Get-ChildItem web\*.js) { node --check $f.FullName; if ($LASTEXITCODE) { throw "$($f.Name) does not parse." } }
node -e "Promise.all(['check','boards','layout'].map(f => import('./web/' + f + '.js'))).then(ms => ms.forEach(m => console.log(m.selftest())))"
if ($LASTEXITCODE) { throw 'The self-test failed.' }
New-Item -ItemType Directory -Force Versions\Archive | Out-Null
Compress-Archive -Path web, skills, .claude-plugin, README.md, LICENSE, CLAUDE.md -DestinationPath $zip
"Archived $zip"
