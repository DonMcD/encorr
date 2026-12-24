# Opening Encorr to the internet

Encorr needs something in front of it that provides HTTPS. Without HTTPS, anyone between you and Encorr can read passwords.

- [Cloudflare Tunnel](#cloudflare-tunnel) is the simplest, and needs no open ports on your router.
- [Caddy, Nginx or Traefik](#caddy-nginx-or-traefik) keep your traffic away from other companies, but need open ports.
- [Your own reverse proxy](#if-you-already-have-a-reverse-proxy) works too, if you already run one.

## Cloudflare Tunnel

A small program called `cloudflared` runs beside Encorr and connects out to Cloudflare. Visitors go to Cloudflare, which provides the HTTPS and passes them through the tunnel. Your home address stays hidden.

You need a Cloudflare account with your own domain added to it. Cloudflare handles the HTTPS, so it can see the traffic to Encorr, including passwords as people sign in.

These steps use Docker Compose. On Unraid, use [the steps for Unraid](#cloudflare-tunnel-on-unraid) below.

### Create the tunnel

1. In the [Cloudflare dashboard](https://dash.cloudflare.com), open **Networking → Tunnels** and create a tunnel. Call it `encorr`.
2. Cloudflare shows a command for installing `cloudflared`. Do not run it. Copy only the token, which is the long text that starts with `eyJ`.
3. Make a folder called `encorr`, or use the one that already holds your `compose.yml`. Save the token there in a file called `.env`:

   ```text
   TUNNEL_TOKEN=paste-your-token-here
   ```

   Keep this file private. Anyone with the token can run your tunnel.

### Start it

1. In the same folder, save this as `compose.yml`, replacing the old one if there is one. Change `encorr.example.com` to the address you want:

   ```yaml
   services:
     encorr:
       image: smokingquack/encorr:latest
       container_name: encorr
       restart: unless-stopped
       environment:
         PUBLIC_URL: https://encorr.example.com
         TRUST_PROXY: 172.30.56.0/24
       volumes:
         - encorr-config:/config
       networks: [proxy, default]
       read_only: true
       cap_drop: [ALL]
       security_opt: ["no-new-privileges:true"]

     cloudflared:
       image: cloudflare/cloudflared:latest
       restart: unless-stopped
       command: tunnel --no-autoupdate run
       environment:
         TUNNEL_TOKEN: ${TUNNEL_TOKEN}
       networks: [proxy]

   networks:
     proxy:
       ipam: { config: [{ subnet: 172.30.56.0/24 }] }

   volumes:
     encorr-config:
   ```

2. Start it:

   ```sh
   docker compose up -d
   ```

If you already ran Encorr from this folder with the same volume name, this keeps your accounts and requests. Otherwise it starts a new, empty Encorr. To keep an existing one, [back it up and restore it](backup.md) into the new one.

Encorr no longer has a port of its own, so everyone goes through the tunnel, at home too.

### Give it an address

1. Back in the Cloudflare dashboard, open your tunnel under **Networking → Tunnels**. It should show as connected.
2. Under **Routes**, press **Add route**, then **Published application**.
3. Enter the subdomain, such as `encorr`, and choose your domain. Together they must match your `PUBLIC_URL`.
4. For **Service URL**, enter `http://encorr:5056`. This is the address inside Docker, so `http` is right here.
5. Press **Add route**. Cloudflare adds the DNS record for you.
6. Open your domain in the dashboard, then **SSL/TLS → Edge Certificates**, and turn on **Always Use HTTPS**. This covers every address on that domain.

Now open your `https://` address and sign in. If this is a new Encorr, run `docker logs encorr` first to get the setup code.

### Cloudflare Tunnel on Unraid

1. Follow [Create the tunnel](#create-the-tunnel), but keep the token somewhere safe instead of making a file.
2. Follow [the network steps for Unraid](unraid.md#use-it-from-outside-your-home), with a `cloudflared` container as the proxy. Give that container your token.
3. Follow [Give it an address](#give-it-an-address), with `http://Encorr:5056` as the **Service URL**.

## Caddy, Nginx or Traefik

You need a domain name that points to your server, and ports 80 and 443 open to it. The files are in [docker/proxy](../docker/proxy).

1. Replace `encorr.example.com` with your own address in `compose.yml` and in the file for the proxy you want.
2. From the `docker/proxy` folder, start one of them:

   | Proxy | Command | Its file | Certificate |
   |---|---|---|---|
   | Caddy, the simplest | `docker compose --profile caddy up -d` | `Caddyfile` | Automatic |
   | Nginx | `docker compose --profile nginx up -d` | `nginx.conf` | Your own, in `certs` |
   | Traefik | `docker compose --profile traefik up -d` | `traefik-encorr.yml`, and your email in `traefik.yml` | Automatic |

3. Run `docker compose logs encorr`, copy the setup code, open your address and create the admin account.

This starts a new, empty Encorr. To keep an existing one, [back it up and restore it](backup.md) into the new one.

If Lidarr runs in Docker too, connect Encorr to its network, so that Encorr can reach it by name.

## If you already have a reverse proxy

Three things matter:

- **Send the original address.** The proxy must pass on `Host`, and set `X-Forwarded-Proto` and `X-Forwarded-For`. It should replace any `X-Forwarded-For` the visitor sent.
- **Set `PUBLIC_URL`** to the full `https://` address people use.
- **Set `TRUST_PROXY`** to the address or network of the proxy, as Encorr sees it. Without it, everyone shares one sign-in limit, and one person's mistakes can lock the others out for a while. Encorr believes whatever this address says, so never list a network that visitors can reach Encorr from directly.

Encorr needs its own address, such as `encorr.example.com`. It does not work in a folder such as `example.com/encorr`.

## Check it

- Opening the `http://` address takes you to `https://`.
- Settings → Activity shows visitors' real addresses. If every line shows the same address, `TRUST_PROXY` or `X-Forwarded-For` is not right.
- Encorr's own port, 5056, does not answer from outside.

## Good habits

- Keep Lidarr off the internet. Only Encorr needs to reach it.
- Give the **Change Lidarr and notification settings** permission only to people you trust as much as an admin. It lets them choose which addresses your server connects to.
- After too many wrong passwords for one account, Encorr stops password sign-in to it for up to 15 minutes. A stranger who knows someone's email could cause that on purpose. Devices already signed in, Plex and single sign-on keep working.
- Update Encorr regularly.
