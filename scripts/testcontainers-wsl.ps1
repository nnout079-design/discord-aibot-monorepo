param(
    [ValidateSet('Ubuntu', 'Ubuntu-22.04', 'Debian', 'kali-linux')]
    [string[]]$Distribution = @('Ubuntu', 'Ubuntu-22.04', 'Debian', 'kali-linux'),
    [ValidateSet('all', 'redis', 'ops-ai', '--list')]
    [string]$Suite = '--list'
)

$ErrorActionPreference = 'Stop'
$runner = Join-Path $PSScriptRoot 'testcontainers-matrix.mjs'
$failed = @()
foreach ($name in $Distribution) {
    Write-Host "Test matrix environment: $name"
    $linuxRunner = & wsl.exe -d $name -- wslpath -u $runner
    if ($LASTEXITCODE -ne 0) {
        $failed += $name
        continue
    }
    & wsl.exe -d $name -- node "$linuxRunner" $Suite
    if ($LASTEXITCODE -ne 0) { $failed += $name }
}
if ($failed.Count) {
    Write-Error "Matrix incomplete in: $($failed -join ', '). Each environment needs Linux Node.js, installed dependencies, compiled Soundproof tests, and its own authenticated Testcontainers Desktop/agent runtime."
    exit 1
}
