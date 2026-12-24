# Encorr

Search for music and request it through Lidarr, in the style of Seer. **In development:** you can set it up, connect Lidarr, search and request music. Do not open it to the internet yet.

## Run it with Docker

```sh
docker compose -f docker/compose.example.yml up -d --build
docker logs encorr
```

Copy the setup code from the log, open http://localhost:5056 and create the admin account. The code changes at every restart and stops working once the admin exists.

| Setting | Meaning |
|---|---|
| `PUBLIC_URL` | The address people use. Set it to your `https://` address when using a reverse proxy |
| `TRUST_PROXY` | Your reverse proxy's address or network. Without it, everyone behind the proxy shares one sign-in limit |
| `CONFIG_DIR` | Where data is kept. `/config` in the container |

Back up the whole `/config` folder. It holds the database and `secret.key`, which unlocks saved passwords and API keys, so keep backups private.

## Work on it

Needs Node 24.7 or newer.

```sh
npm install
npm run dev:server   # http://127.0.0.1:5056, prints the setup code
npm run dev:web      # http://localhost:5173, reloads as you edit
npm test && npm run typecheck
```

To include the tests that use a real Lidarr, set `LIDARR_TEST_URL` and `LIDARR_TEST_KEY`. Use a throwaway one: the tests add and remove music.
