<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="apps/web/public/logo/encorr-logo-on-dark.svg">
  <img src="apps/web/public/logo/encorr-logo-on-light.svg" alt="Encorr" width="320">
</picture>

### Music requests for you, your family and your friends

Find an album, press **Request**, and [Lidarr](https://lidarr.audio) does the rest.

**[encorr.app](https://encorr.app)** · [Install](https://encorr.app/install/) · [Unraid](https://encorr.app/install/unraid/) · [Guides](https://encorr.app/guides/) · [FAQ](https://encorr.app/faq/) · [Docker Hub](https://hub.docker.com/r/smokingquack/encorr) · [Ko-fi](https://ko-fi.com/smokingquack)

<img src="docs/images/discover.jpg" alt="The Discover page, with recent requests and suggested albums" width="75%">&nbsp;&nbsp;<img src="docs/images/phone.jpg" alt="The same page on a phone" width="21.5%">

</div>

## What is Encorr?

Lidarr finds and organises music, but it isn't made for sharing with other people. Encorr is a friendly website that sits in front of it. If you know Seer or Overseerr for films and TV, this is the same idea for music.

- 🔎 **Easy search.** Look for artists, albums, songs or genres. Small spelling mistakes are fine.
- 💜 **Suggestions for each person,** based on what they have requested.
- 🎧 **Listen first.** Play a 30-second clip of a song before you request its album.
- 🔁 **Follow artists** and see their new albums on your Discover page.
- 📥 **Import playlists** from Spotify and YouTube, then choose which albums to request.
- 📱 **Made for phones.** Add it to your home screen and it works like an app.
- 👥 **Accounts for everyone.** Choose who can request, how much, and who needs approval.
- 🔑 **Sign in your way,** with a password, Plex or single sign-on.
- 🔔 **Notifications** through Discord or a webhook.

## Guides

Step-by-step guides are on **[encorr.app](https://encorr.app/guides/)**:

- [Install with Docker](https://encorr.app/install/) or [on Unraid](https://encorr.app/install/unraid/)
- [Connect Lidarr](https://encorr.app/guides/connect-lidarr/)
- [Invite people](https://encorr.app/guides/invite-people/) and [set groups and limits](https://encorr.app/guides/groups-and-limits/)
- [Request music](https://encorr.app/guides/request-music/) and [manage requests](https://encorr.app/guides/manage-requests/)
- [Sign in with Plex or single sign-on](https://encorr.app/guides/plex-and-single-sign-on/)
- [Get notifications](https://encorr.app/guides/notifications/)
- [Open it to the internet](https://encorr.app/guides/open-to-the-internet/)
- [Back up and upgrade](https://encorr.app/guides/backup-and-upgrade/)

To get started quickly, follow the steps below.

## Before you start

You need:

1. **Docker** on the computer or server that will run Encorr. If you don't have it, install [Docker Desktop](https://docs.docker.com/get-started/get-docker/) on Windows or Mac, or [Docker Engine](https://docs.docker.com/engine/install/) on Linux.
2. **Lidarr**, already set up and able to download music.

Using Unraid? Follow the [Unraid guide](docs/unraid.md) instead of the steps below.

## Install

### 1. Make a folder with one file in it

Make a folder called `encorr`. Inside it, create a file called `compose.yml` and paste this in:

```yaml
services:
  encorr:
    image: smokingquack/encorr:latest
    container_name: encorr
    restart: unless-stopped
    ports:
      - "5056:5056"
    volumes:
      - encorr-config:/config
    read_only: true
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]

volumes:
  encorr-config:
```

### 2. Start Encorr

Open a terminal in that folder and run:

```sh
docker compose up -d
```

### 3. Get your setup code

```sh
docker logs encorr
```

Look for a line like `Setup code: ABCD-EFGH-JKMN` and copy the code. It proves that the server is yours.

### 4. Create your account

Open **http://localhost:5056** in your browser. If Encorr runs on another computer, use that computer's address instead, such as `http://192.168.1.10:5056`.

Enter the setup code, your name, your email and a password. This first account is the admin.

### 5. Connect Lidarr

1. In Lidarr, open **Settings → General** and copy the **API Key**.
2. In Encorr, open **Server → Lidarr**. Enter Lidarr's address, such as `http://192.168.1.10:8686`, and paste the key.
3. Press **Test connection**.
4. Choose the quality, metadata profile and folder for new music, then save.

> [!TIP]
> Don't use `localhost` for Lidarr's address. Inside Docker, `localhost` means Encorr itself. Use the address of the computer that runs Lidarr.

That's it. Search for an album you love and press **Request**.

## What the labels mean

| Label | Meaning |
|---|---|
| **Requested** | Lidarr is looking for it |
| **Waiting for approval** | Someone has to approve it first. Covers say **Needs approval** |
| **Downloading** | On its way |
| **Available** | Ready to play |
| **Partly available** | Some of the music is there |
| **Needs help** | An admin has to find the right album |
| **Error** | It didn't work. An admin can try again |
| **Declined** | An admin said no |

## Invite people

Open **Server → People** and press **Invite someone**. Choose a group, then send them the link. It works once and lasts a week.

Each group has its own permissions and request limit, which you can change under **Server → Groups**. You can also change a single person's permissions there.

To let people sign in with Plex or single sign-on, open **Server → Sign-in**. There are [steps for Authentik](docs/authentik.md).

## Import a playlist

Open **Requests** and press **Import a playlist**. Encorr finds the albums your songs are on, and you choose which to request.

- **Spotify:** save your playlist as a `.csv` file with [Exportify](https://exportify.app/), a free tool that isn't part of Encorr, then choose that file.
- **YouTube:** paste a link to a public or unlisted playlist. An admin has to add a free Google key first, under **Server → YouTube**.

## Use it away from home

> [!WARNING]
> Never open port 5056 on your router. Encorr needs HTTPS in front of it, or strangers could read your password.

[Opening Encorr to the internet](docs/internet.md) shows how, step by step. Cloudflare Tunnel is the easiest way.

## Update

In your `encorr` folder, run:

```sh
docker compose pull
docker compose up -d
```

Your accounts, requests and settings stay. [Backing up and upgrading](docs/backup.md) shows how to keep a copy first.

## Something not working?

The [FAQ](https://encorr.app/faq/) answers common questions. If you're still stuck, [report a problem](https://github.com/SmokingQuack/encorr/issues).

| Problem | Try this |
|---|---|
| The page doesn't open | Run `docker logs encorr` and read the last lines. Check that you used port 5056 |
| "Port is already allocated" | Something else uses port 5056. Change `"5056:5056"` to `"5057:5056"`, run `docker compose up -d`, and open port 5057 instead |
| The setup code is refused | It changes every time Encorr restarts. Run `docker logs encorr` again and use the last one |
| Encorr can't reach Lidarr | Use the computer's address, not `localhost`. Check that the same address opens Lidarr in your browser |
| A request stays on "Requested" | Open that artist in Lidarr. If Lidarr can't find a download either, Encorr has to wait for it |
| "Too many attempts" | Wait 15 minutes, or sign in from a browser you have used before |

## Settings

Most people don't need these. Everything else is set inside Encorr.

| Setting | What it does |
|---|---|
| `PUBLIC_URL` | The full address people use, such as `https://encorr.example.com`. Set it when you use HTTPS, Plex or single sign-on |

To set it, add this to `compose.yml` under `restart: unless-stopped`, lined up with it:

```yaml
    environment:
      PUBLIC_URL: https://encorr.example.com
```

<details>
<summary><b>For developers</b></summary>

Needs Node 24.7 or newer.

```sh
npm install
npm run dev:server   # http://127.0.0.1:5056, prints the setup code
npm run dev:web      # http://localhost:5173, reloads as you edit
npm test && npm run typecheck
```

To include the tests that use a real Lidarr, set `LIDARR_TEST_URL` and `LIDARR_TEST_KEY`. Use a throwaway one: the tests add and remove music.

</details>

## Support Encorr

Encorr is free. If you enjoy it, you can [buy me a coffee on Ko-fi](https://ko-fi.com/smokingquack). ☕

## Licence

[MIT](LICENSE)
