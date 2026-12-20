#requires -Version 5.1
$ErrorActionPreference = 'Stop'
$idText = (Read-Host 'Telegram application API ID').Trim()
$apiId = 0
if (![int]::TryParse($idText, [ref]$apiId) -or $apiId -lt 1) {
    throw 'Enter a positive Telegram application API ID.'
}
$secret = Read-Host 'Telegram application API Hash' -AsSecureString
$buffer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
try {
    $apiHash = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($buffer).Trim().ToLowerInvariant()
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($buffer)
    $secret.Dispose()
}
if ($apiHash -notmatch '^[a-f0-9]{32}$') {
    throw 'Enter the 32-character hexadecimal API Hash.'
}
$configPath = Join-Path $PSScriptRoot '../lib/telegram_app.local.json'
$config = @{ apiId = $apiId; apiHash = $apiHash } | ConvertTo-Json -Compress
[IO.File]::WriteAllText($configPath, $config)
Write-Host 'Telegram application configured. Reload MediaLatch in chrome://extensions.'
