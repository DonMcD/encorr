<picture>
  <source media="(prefers-color-scheme: dark)" srcset="apps/web/public/logo/encorr-logo-on-dark.svg">
  <img src="apps/web/public/logo/encorr-logo-on-light.svg" alt="Encorr" width="280">
</picture>

# Encorr

Search for music and request it through Lidarr, in the style of Seer. People search or browse, press Request, and Encorr adds the album or artist to Lidarr with the profiles you chose. It works on phones and can be added to the home screen.

## Run it with Docker

The image is `smokingquack/encorr` on Docker Hub, for Intel/AMD and ARM. While it is private, run `docker login -u smokingquack` first.

```sh
docker compose -f docker/compose.example.yml up -d
docker logs encorr
```

Copy the setup code from the log, open http://localhost:5056 and create the admin account. The code changes at every restart and stops working once the admin exists.

On Unraid, follow [Encorr on Unraid](docs/unraid.md) instead.

To use it from outside your home, read [Opening Encorr to the internet](docs/internet.md) first.

| Setting | Meaning |
|---|---|
| `PUBLIC_URL` | The address people use. Set it to your `https://` address when using a reverse proxy |
| `TRUST_PROXY` | Your reverse proxy's address or network. Without it, everyone behind the proxy shares one sign-in limit |
| `CONFIG_DIR` | Where data is kept. `/config` in the container |

[Backing up and upgrading](docs/backup.md) shows how to keep your data safe.

## Who can do what

Each person is in one group. Under People → Groups, an admin chooses what each group may do, how much it may request, and its Lidarr defaults. Single permissions can be changed for one person under People → Edit.

## Plex and single sign-on

Set these up under Settings → Sign-in. Set `PUBLIC_URL` first, because both send people back to that address.

- **Plex:** press **Find my Plex server**. Only people who can use that server can sign in.
- **OpenID Connect:** register Encorr with your service using the redirect address shown there, ending in `/signed-in`.

Existing accounts are never joined by email address. Sign in first, then connect the other account on the Account page.

## Work on it

Needs Node 24.7 or newer.

```sh
npm install
npm run dev:server   # http://127.0.0.1:5056, prints the setup code
npm run dev:web      # http://localhost:5173, reloads as you edit
npm test && npm run typecheck
```

To include the tests that use a real Lidarr, set `LIDARR_TEST_URL` and `LIDARR_TEST_KEY`. Use a throwaway one: the tests add and remove music.

## Licence

[MIT](LICENSE)
