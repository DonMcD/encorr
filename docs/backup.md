# Backing up and upgrading

Everything Encorr keeps is in `/config`: the database, and `secret.key`, which unlocks the saved Lidarr key and other secrets. You need both. Keep backups private, because together they give access to Lidarr.

These commands expect the container to be called `encorr`, as in `docker/compose.example.yml`. Otherwise, use the name that `docker ps` shows.

## Back up

```sh
docker stop encorr
docker run --rm --volumes-from encorr -v "$PWD:/backup" alpine tar czf /backup/encorr-backup.tgz -C /config .
docker start encorr
```

## Restore

This replaces everything in the Encorr you restore into.

```sh
docker stop encorr
docker run --rm --volumes-from encorr -v "$PWD:/backup" alpine sh -c 'rm -rf /config/* && tar xzf /backup/encorr-backup.tgz -C /config'
docker start encorr
```

## Upgrade

Back up first. Then get the new version and start it:

```sh
docker compose -f docker/compose.example.yml pull
docker compose -f docker/compose.example.yml up -d
```

Behind one of the example proxies, run these in `docker/proxy` instead, with your proxy's name: `docker compose --profile caddy pull`, then `docker compose --profile caddy up -d`.

Encorr upgrades its database by itself. When it does, it first keeps a copy next to it, such as `encorr-before-upgrade-5.db`. Once you are happy with the new version, you can delete the copy.

## Go back to an older version

An older Encorr refuses to open a newer database, so put the copy back as well. Anything that happened after the upgrade is lost. Use the number in the name of your own copy:

```sh
docker stop encorr
docker run --rm --volumes-from encorr alpine sh -c 'cd /config && test -f encorr-before-upgrade-5.db && rm -f encorr.db encorr.db-wal encorr.db-shm && mv encorr-before-upgrade-5.db encorr.db'
```

Then change `latest` in the compose file to the older version, such as `smokingquack/encorr:0.1.0`, and run `docker compose -f docker/compose.example.yml up -d`.
