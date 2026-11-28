param(
    [ValidateSet(
        'discord-soundproof-bot',
        'airhornbot-bot',
        'discord-aibot-bot',
        'discord-modbot',
        'discord-lkeff-listen-bot',
        'lkeff-listen-bot'
    )]
    [string[]]$App = @(
        'discord-soundproof-bot',
        'airhornbot-bot',
        'discord-aibot-bot',
        'discord-modbot',
        'discord-lkeff-listen-bot',
        'lkeff-listen-bot'
    )
)

$ErrorActionPreference = 'Stop'

$apps = $App

$fly = Get-Command fly -ErrorAction Stop

foreach ($app in $apps) {
    $secureToken = Read-Host "Enter the Discord bot token for $app" -AsSecureString
    $tokenPointer = [IntPtr]::Zero
    $token = $null
    $process = $null

    try {
        $tokenPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
        $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenPointer)
        if ([string]::IsNullOrWhiteSpace($token)) {
            throw "An empty token was entered for $app."
        }

        $startInfo = [Diagnostics.ProcessStartInfo]::new()
        $startInfo.FileName = $fly.Source
        $startInfo.Arguments = "secrets import --app $app"
        $startInfo.UseShellExecute = $false
        $startInfo.RedirectStandardInput = $true

        $process = [Diagnostics.Process]::new()
        $process.StartInfo = $startInfo
        if (-not $process.Start()) {
            throw "Could not start flyctl for $app."
        }

        $process.StandardInput.WriteLine("DISCORD_TOKEN=$token")
        $process.StandardInput.Close()
        $process.WaitForExit()

        if ($process.ExitCode -ne 0) {
            throw "flyctl failed to import the Discord token for $app (exit code $($process.ExitCode))."
        }
    }
    finally {
        $token = $null
        if ($tokenPointer -ne [IntPtr]::Zero) {
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPointer)
        }
        if ($secureToken) {
            $secureToken.Dispose()
        }
        if ($process) {
            $process.Dispose()
        }
    }
}

Write-Host 'Discord token secrets imported for all selected Fly apps.'
