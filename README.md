# eSign by Opsenq

Electronic signature platform for Opsenq utility tools. White-labeled deployment of OpenSign.

## Architecture

- **Frontend**: React app (Vite) - `esign-client`
- **Backend**: Node.js/Parse Server - `esign-server`
- **Database**: MongoDB
- **Reverse Proxy**: Caddy (HTTPS)

## Quick Start (Local Development)

### Prerequisites
- Docker & Docker Compose
- Git

### 1. Clone and Build

```bash
git clone <repo-url>
cd OpenSign

# Build images
docker build -f Dockerfile.server -t esign-server .
docker build -f Dockerfile.client -t esign-client .
```

### 2. Configure Environment

Edit `.env.prod` with your settings:

```bash
# JWT Secret (must match utility.opsenq.com)
EXTERNAL_JWT_SECRET="your-jwt-secret"

# Gmail SMTP
SMTP_PASS=your-google-app-password
```

### 3. Run

```bash
docker compose up -d
```

### 4. Access

- **App**: http://localhost:3001
- **Auth URL**: http://localhost:3001/auth?token=YOUR_JWT

---

## Production Deployment (AWS)

### 1. Build Images

```bash
docker build -f Dockerfile.server -t esign-server .
docker build -f Dockerfile.client -t esign-client .
```

### 2. Update `.env.prod` for Production

```bash
# URLs
HOST_URL=https://esign.opsenq.com
PUBLIC_URL=https://esign.opsenq.com

# JWT (must match utility.opsenq.com)
EXTERNAL_JWT_SECRET="OD7ikX5n+YkJDMjTCKtNOg3Br6NQpFpLHL39ApwRWKE="
EXTERNAL_JWT_ISSUER=https://utility.opsenq.com

# Gmail SMTP
SMTP_ENABLE=true
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER_EMAIL=noreply@opsenq.com
SMTP_PASS=your-app-password
```

### 3. Update Caddyfile for HTTPS

```
esign.opsenq.com {
    reverse_proxy client:3000
    handle_path /api/* {
        reverse_proxy server:8080
    }
}
```

### 4. Run

```bash
docker compose up -d
```

### 5. AWS Security Group Settings

Open the following inbound ports to the public (0.0.0.0/0):

| Port | Type | Description |
|------|------|-------------|
| **443** | HTTPS | Main application access (SSL) |
| **80** | HTTP | Required for Caddy to auto-generate SSL certificates (ACME challenge) |
| **22** | SSH | (Optional) Limit to your IP only for management |

**Important:** You **must** open Port 80. Caddy needs it to validate your domain and automatically fetch the SSL certificate from Let's Encrypt. Caddy will then redirect HTTP traffic to HTTPS automatically.

### 6. Cloudflare Configuration (If using Cloudflare)

### 6. Cloudflare Configuration (Best & Easiest)

We have configured the app to run in **HTTP-only mode** (Port 80) to make Cloudflare setup easy.

1.  **SSL/TLS Mode**: **Flexible** or **Full**.
    *   ✅ **Flexible**: Easiest. Cloudflare handles SSL. Connection to AWS is HTTP.
    *   ✅ **Full**: Also works. Cloudflare talks to AWS on HTTP (if Origin Pull is standard).

2.  **Ports on AWS**: Open **Port 80 (HTTP)** only.
    *   Port 443 is **NOT** needed on AWS Security Group anymore.

This prevents the "Infinite Redirect Loop" issue because Caddy will no longer try to force HTTPS. Cloudflare handles the HTTPS for the user.



---

## Authentication Flow

This app uses **external JWT authentication** from `utility.opsenq.com`:

1. User clicks "eSign" tool on utility.opsenq.com
2. Parent app generates JWT with user info
3. User is redirected to `https://esign.opsenq.com/auth?token=JWT`
4. eSign validates JWT and creates user session
5. User can now sign documents

**No login page** - Direct access without token shows auth error.

---

## JWT Token Format

```json
{
  "external_user_id": "user-123",
  "email": "user@example.com",
  "name": "John Doe",
  "iss": "https://utility.opsenq.com",
  "aud": "esign",
  "exp": 1234567890,
  "iat": 1234567890
}
```

---

## Environment Variables

| Variable | Description |
|----------|-------------|
| `EXTERNAL_JWT_SECRET` | Shared secret with utility.opsenq.com |
| `EXTERNAL_JWT_ISSUER` | `https://utility.opsenq.com` |
| `SMTP_PASS` | Google App Password for email |
| `MONGODB_URI` | MongoDB connection string |
| `HOST_URL` | Public URL of this app |

---

## Docker Commands Reference

```bash
# Build
docker build -f Dockerfile.server -t esign-server .
docker build -f Dockerfile.client -t esign-client .

# Run
docker compose up -d

# Stop
docker compose down

# View logs
docker compose logs -f

# Rebuild and restart
docker compose down
docker build -f Dockerfile.server -t esign-server .
docker build -f Dockerfile.client -t esign-client .
docker compose up -d
```

---

## Support

- Email: support@opsenq.com
- Website: https://opsenq.com
