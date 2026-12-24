# Opening Encorr to the internet

Encorr needs a reverse proxy in front of it that provides HTTPS. Without HTTPS, anyone between you and Encorr can read passwords.

## Quick setup

You need a domain name that points to your server, and ports 80 and 443 open to it. The files are in [docker/proxy](../docker/proxy).

1. Replace `encorr.example.com` with your own address in `compose.yml` and in the file for the proxy you want.
2. While the image on Docker Hub is private, run `docker login -u smokingquack` on the server once.
3. From the `docker/proxy` folder, start one of them:

   | Proxy | Command | Its file | Certificate |
   |---|---|---|---|
   | Caddy, the simplest | `docker compose --profile caddy up -d` | `Caddyfile` | Automatic |
   | Nginx | `docker compose --profile nginx up -d` | `nginx.conf` | Your own, in `certs` |
   | Traefik | `docker compose --profile traefik up -d` | `traefik-encorr.yml`, and your email in `traefik.yml` | Automatic |

4. Run `docker compose logs encorr`, copy the setup code, open your address and create the admin account.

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
