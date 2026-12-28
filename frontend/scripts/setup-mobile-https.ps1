$ErrorActionPreference = 'Stop'

$opensslCommand = Get-Command openssl -ErrorAction Stop
$route = Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' |
    Sort-Object RouteMetric |
    Select-Object -First 1
if (-not $route) {
    throw 'No IPv4 default route was found. Connect to the network used by the phone, then rerun this script.'
}

$lanAddress = Get-NetIPAddress -AddressFamily IPv4 -InterfaceIndex $route.InterfaceIndex -AddressState Preferred |
    Where-Object { $_.IPAddress -notlike '169.254.*' } |
    Select-Object -First 1
if (-not $lanAddress) {
    throw 'No usable LAN IPv4 address was found on the active network interface.'
}

$certDirectory = Join-Path $env:LOCALAPPDATA 'VisionInspect\dev-certs'
New-Item -ItemType Directory -Path $certDirectory -Force | Out-Null

$caCertificate = Join-Path $certDirectory 'ca.pem'
$caPrivateKey = Join-Path $certDirectory 'ca-key.pem'
$serverCertificate = Join-Path $certDirectory 'server-cert.pem'
$serverPrivateKey = Join-Path $certDirectory 'server-key.pem'
$requestFile = Join-Path $certDirectory 'server.csr'
$caConfig = Join-Path $certDirectory 'ca.cnf'
$serverConfig = Join-Path $certDirectory 'server.cnf'

if ((Test-Path $caCertificate) -xor (Test-Path $caPrivateKey)) {
    throw "The local CA files are incomplete in '$certDirectory'. Restore both ca.pem and ca-key.pem or move the incomplete files before retrying."
}

if (-not (Test-Path $caCertificate)) {
    @'
[req]
prompt = no
distinguished_name = dn
x509_extensions = v3_ca

[dn]
CN = VisionInspect Local Development CA

[v3_ca]
basicConstraints = critical,CA:TRUE,pathlen:0
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
'@ | Set-Content -Path $caConfig -Encoding Ascii

    & $opensslCommand.Source req -x509 -newkey rsa:3072 -nodes -sha256 -days 3650 `
        -keyout $caPrivateKey -out $caCertificate -config $caConfig -extensions v3_ca
    if ($LASTEXITCODE -ne 0) {
        throw 'OpenSSL failed to create the local development CA.'
    }
}

$ipAddress = $lanAddress.IPAddress
@"
[req]
prompt = no
distinguished_name = dn
req_extensions = server_ext

[dn]
CN = $ipAddress

[server_ext]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = @alt_names

[alt_names]
IP.1 = $ipAddress
DNS.1 = localhost
IP.2 = 127.0.0.1
"@ | Set-Content -Path $serverConfig -Encoding Ascii

& $opensslCommand.Source req -new -newkey rsa:2048 -nodes -sha256 `
    -keyout $serverPrivateKey -out $requestFile -config $serverConfig
if ($LASTEXITCODE -ne 0) {
    throw 'OpenSSL failed to create the HTTPS server certificate request.'
}

& $opensslCommand.Source x509 -req -in $requestFile -CA $caCertificate -CAkey $caPrivateKey `
    -CAcreateserial -out $serverCertificate -days 397 -sha256 -extfile $serverConfig -extensions server_ext
if ($LASTEXITCODE -ne 0) {
    throw 'OpenSSL failed to sign the HTTPS server certificate.'
}

Remove-Item -LiteralPath $requestFile
Write-Output "HTTPS certificate created for $ipAddress."
Write-Output "Install this public CA certificate as trusted on the test phone: $caCertificate"
Write-Output "The CA private key is local to this Windows account. Do not copy or share ca-key.pem."
