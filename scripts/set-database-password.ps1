$ErrorActionPreference = 'Stop'
$envPath = Join-Path $PSScriptRoot '../backend/.env'
$contents = [System.IO.File]::ReadAllText($envPath)
$pattern = [regex]::new('(?m)^(DATABASE_URL=)(postgres(?:ql)?://[^:/@\r\n]+:)[^\r\n]*(@[^@\r\n]+)(\r?)$')
if ($pattern.Matches($contents).Count -ne 1) {
    throw 'Expected one PostgreSQL DATABASE_URL in backend/.env.'
}

$password = Read-Host 'Enter the PLAYSPACE Supabase database password' -AsSecureString
$passwordPointer = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($password)
try {
    $plainPassword = [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
    if ([string]::IsNullOrEmpty($plainPassword)) {
        throw 'The database password cannot be empty.'
    }
    $encodedPassword = [System.Uri]::EscapeDataString($plainPassword)
    $updated = $pattern.Replace($contents, {
        param($match)
        $match.Groups[1].Value + $match.Groups[2].Value + $encodedPassword + $match.Groups[3].Value + $match.Groups[4].Value
    })
    [System.IO.File]::WriteAllText($envPath, $updated, [System.Text.UTF8Encoding]::new($false))
    Write-Output 'Database password updated locally.'
} finally {
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
    $plainPassword = $null
    $encodedPassword = $null
}
