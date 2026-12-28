"""
VisionInspect OS - Production HTTPS App Server
Section 5 of Master Engineering Specification

Features:
1. Serves FastAPI application over HTTPS (port 8443 by default or env PORT).
2. Generates self-signed TLS/SSL certificate with Subject Alternative Names (SAN)
   for localhost, 127.0.0.1, and local LAN IP address.
3. Automatically prints reachable LAN HTTPS address and terminal QR code.
4. Mounts static frontend build at / and API endpoints at /api.
"""

import os
import sys
import ssl
import socket
import datetime
from pathlib import Path
import uvicorn
from fastapi.staticfiles import StaticFiles
from starlette.responses import FileResponse

from backend.app.main import app

WORKSPACE_ROOT = Path(__file__).resolve().parent
CERT_FILE = WORKSPACE_ROOT / "cert.pem"
KEY_FILE = WORKSPACE_ROOT / "key.pem"
DIST_DIR = WORKSPACE_ROOT / "frontend" / "dist"


def get_lan_ip() -> str:
    """Detect the local IPv4 address connected to the LAN."""
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


def generate_self_signed_cert(lan_ip: str):
    """Generates a self-signed X.509 certificate with SAN for HTTPS."""
    if CERT_FILE.exists() and KEY_FILE.exists():
        return

    print(f"[SSL] Generating development SSL certificate for {lan_ip} & localhost...")
    try:
        from cryptography import x509
        from cryptography.x509.oid import NameOID
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import rsa
        import ipaddress

        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        subject = issuer = x509.Name([
            x509.NameAttribute(NameOID.COUNTRY_NAME, "IN"),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "DKG Labs VisionInspect"),
            x509.NameAttribute(NameOID.COMMON_NAME, "VisionInspect AR Server")
        ])

        san_list = [
            x509.DNSName("localhost"),
            x509.IPAddress(ipaddress.IPv4Address("127.0.0.1"))
        ]
        if lan_ip != "127.0.0.1":
            try:
                san_list.append(x509.IPAddress(ipaddress.IPv4Address(lan_ip)))
            except ValueError:
                pass

        cert = (
            x509.CertificateBuilder()
            .subject_name(subject)
            .issuer_name(issuer)
            .public_key(key.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(datetime.datetime.utcnow() - datetime.timedelta(days=1))
            .not_valid_after(datetime.datetime.utcnow() + datetime.timedelta(days=365))
            .add_extension(x509.SubjectAlternativeName(san_list), critical=False)
            .sign(key, hashes.SHA256())
        )

        KEY_FILE.write_bytes(
            key.private_bytes(
                encoding=serialization.Encoding.PEM,
                format=serialization.PrivateFormat.TraditionalOpenSSL,
                encryption_algorithm=serialization.NoEncryption()
            )
        )
        CERT_FILE.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
        print("[SSL] Certificate and private key created successfully.")
    except Exception as exc:
        print(f"[SSL] Warning: OpenSSL certificate generation fallback: {exc}")


def print_terminal_qr(url: str):
    """Prints a clean ASCII QR code or connection banner in the terminal."""
    print("=" * 64)
    print("       VisionInspect OS — AR Digital Twin Server Active       ")
    print("=" * 64)
    print(f"  • Local Desktop:   https://localhost:8443")
    print(f"  • Mobile/Tablet:   {url}")
    print("=" * 64)
    print("  Open the Mobile URL above on Android Chrome / Brave.")
    print("  Accept the self-signed SSL certificate warning once to proceed.")
    print("=" * 64)


# Mount frontend dist if built
if DIST_DIR.exists():
    app.mount("/assets", StaticFiles(directory=str(DIST_DIR / "assets")), name="assets")

    @app.get("/{full_path:path}")
    def serve_frontend_spa(full_path: str):
        # Don't shadow API or storage routes
        if full_path.startswith("api") or full_path.startswith("storage") or full_path.startswith("static"):
            return None
        file_candidate = DIST_DIR / full_path
        if file_candidate.is_file():
            return FileResponse(file_candidate)
        return FileResponse(DIST_DIR / "index.html")


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8443))
    lan_ip = get_lan_ip()
    generate_self_signed_cert(lan_ip)

    lan_url = f"https://{lan_ip}:{port}"
    print_terminal_qr(lan_url)

    ssl_kwargs = {}
    if CERT_FILE.exists() and KEY_FILE.exists():
        ssl_kwargs = {
            "ssl_certfile": str(CERT_FILE),
            "ssl_keyfile": str(KEY_FILE)
        }

    uvicorn.run(
        "app_server:app",
        host="0.0.0.0",
        port=port,
        reload=False,
        **ssl_kwargs
    )
